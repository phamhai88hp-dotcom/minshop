import { defineMiddleware } from 'astro:middleware';
import type { APIContext, MiddlewareNext } from 'astro';
import { env } from 'cloudflare:workers';
import { verifyAccessJwt } from './features/auth/access';
import { accessGateDecision } from './features/auth/accessGate';
import { staffSessionUid, verifySession, verifyStaffSession } from './features/auth/session';
import { getActiveStaffAuth, toAdminUser } from './features/auth/staff';
import { isRevoked } from './features/auth/sessionGuard';
import {
  allowed,
  can,
  COST_FIELDS,
  ownerUser,
  routeNeed,
  type AdminUser,
} from './features/auth/permissions';
import { actionLabel, shouldAudit, submittedFields } from './features/auth/auditCore';
import { auditTarget, changesFrom, snapshot, writeAudit } from './features/auth/audit';
import { adminCredential } from './features/auth/admin';
import {
  getStoreSettings,
  parseStoreSettings,
  STORE_SETTINGS_SQL,
} from './features/settings/db';
import {
  MENU_ITEMS_SQL,
  EMPTY_MENUS,
  groupMenus,
  type MenuItemRow,
} from './features/navigation/db';
import {
  checkRateLimit,
  rateLimitBucket,
  rateLimitedResponse,
} from './features/auth/rateLimit';
import {
  responseCacheControl,
} from './features/cache/public';
import { addCacheTags, responseCacheTags } from './features/cache/tags';
import { normalizeSearchQuery } from './features/search/query';
import { isForbiddenFormOrigin } from './features/auth/formOrigin';

/**
 * Admin auth gate. Protects BOTH the admin UI (`/admin/*`) and the admin API
 * (`/api/admin/*`) — the API is a separate path, so gating only `/admin` would
 * leave the mutation endpoints open.
 *
 * Precedence:
 *   1. Local dev (`astro dev`) → always allowed (no Access in front of localhost).
 *   2. Admin password set in D1 (via the setup wizard) → form login at
 *      `/admin/login` (password + optional Turnstile) that issues a signed session
 *      cookie; protected requests without a valid cookie are redirected to the
 *      login form (APIs get 401).
 *   3. Cloudflare Access assertion present → ALWAYS verify the JWT signature
 *      against the team JWKS (forge-proof, even against direct *.workers.dev
 *      hits). Access mode REQUIRES CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD; without
 *      both, an assertion is rejected (403) rather than trusted — a bare header is
 *      forgeable at the public origin, so trust-on-presence is a bypass.
 *   4. BOOTSTRAP (first run): no password yet and no Access → the setup wizard
 *      (`/admin/setup`) is OPEN so the operator can create the password; the rest
 *      of /admin bounces there. The wizard auto-logs-you-in on save, which trips
 *      step 2 and closes the window. Set the password promptly, or front /admin
 *      with Access, on a public deploy.
 *
 * Cloudflare Access is the recommended production protection (edge SSO/MFA); the
 * wizard-set password is the built-in alternative. See README → Admin auth. JWT
 * verification lives in features/auth/access.ts; session signing in
 * features/auth/session.ts.
 */
function isProtected(pathname: string): boolean {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/api/admin' ||
    pathname.startsWith('/api/admin/')
  );
}

async function gate(context: APIContext, next: MiddlewareNext): Promise<Response> {
  // Runtime settings overlay (store name etc.) — only for HTML page requests, so
  // the storefront/admin can reflect wizard-set values without a redeploy. APIs and
  // static assets skip it (one indexed D1 read per page, not per asset/API call).
  const path = context.url.pathname;
  const isDocument =
    !path.startsWith('/api/') &&
    !path.startsWith('/_') &&
    !path.startsWith('/partials/');
  if (isDocument) {
    // Storefront documents also need the header/footer menus. Both reads go in
    // ONE batch so /cart, /checkout, /account, /order, and /pay — which are never
    // edge-cached — don't pay a second D1 round trip.
    const wantsMenus = !path.startsWith('/admin');
    try {
      if (wantsMenus) {
        const [settings, menus] = await env.DB.batch<Record<string, string>>([
          env.DB.prepare(STORE_SETTINGS_SQL),
          env.DB.prepare(MENU_ITEMS_SQL),
        ]);
        context.locals.settings = parseStoreSettings(
          (settings.results ?? []) as Array<{ key: string; value: string }>,
        );
        context.locals.menus = groupMenus(
          (menus.results ?? []) as unknown as MenuItemRow[],
          context.locals.settings.homePage,
        );
      } else {
        context.locals.settings = await getStoreSettings(env.DB);
      }
    } catch {
      // A batch is all-or-nothing, so a missing `menu_items` table (pre-migration)
      // would take settings down with it — and losing settings silently
      // disables the first-run setup funnel below. Retry settings alone.
      // Empty menus render a bare header and a copyright-only footer: degraded
      // but navigable. Losing settings is not.
      try {
        context.locals.settings = await getStoreSettings(env.DB);
        context.locals.menus = EMPTY_MENUS;
      } catch {
        // Settings table missing too → fall back to build-time defaults.
      }
    }
  }

  // First-run funnel: until the setup wizard is finished, send the STOREFRONT to it
  // too — the admin already redirects /admin → /admin/setup the same way. Skips
  // /admin (its own gate), /api, and assets to avoid loops; only fires once settings
  // loaded and setup_complete isn't set.
  if (
    isDocument &&
    !path.startsWith('/admin') &&
    context.locals.settings &&
    !context.locals.settings.setupComplete
  ) {
    return context.redirect('/admin/setup', 302);
  }

  // Throttle anonymous, resource-spending mutations and cache-missing searches.
  // Webhooks are excluded: providers retry them and signatures are verified.
  const bucket = rateLimitBucket(
    context.request.method,
    path,
    normalizeSearchQuery(context.url.searchParams.get('q') ?? '') !== '',
  );
  if (bucket) {
    const limiter =
      bucket === 'auth'
        ? env.AUTH_RATE_LIMITER
        : bucket === 'checkout'
          ? env.CHECKOUT_RATE_LIMITER
          : env.SEARCH_RATE_LIMITER;
    try {
      if (!(await checkRateLimit(limiter, context.request, path))) {
        console.warn(JSON.stringify({ event: 'rate_limited', bucket, path }));
        return rateLimitedResponse(path);
      }
    } catch (error) {
      // A limiter outage must not make checkout or login unavailable. Binding
      // failures remain visible in Workers Logs for operational follow-up.
      console.error(
        JSON.stringify({
          event: 'rate_limit_error',
          bucket,
          path,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  if (!isProtected(context.url.pathname)) return next();

  // 1. Localhost dev has no Access edge — don't lock yourself out.
  if (import.meta.env.DEV) return authorize(context, next, ownerUser());

  // 2. Steady state: an admin password is set (via the setup wizard) → require a
  //    valid signed session. Checked before the Access header so it can't be
  //    bypassed by forging it.
  const cred = await adminCredential(env.DB);
  if (cred.enabled) {
    // The login page itself must be reachable unauthenticated (to log in).
    if (path === '/admin/login') return next();
    const session = context.cookies.get('admin_session')?.value ?? null;
    // Sign/verify with AUTH_SECRET (high-entropy key); the credential is the bound tag.
    const signingKey = env.AUTH_SECRET || cred.tagSource;
    const now = Date.now() / 1000;
    // Owner (setup-wizard password): v1 token, every permission. A token ended
    // by "Đăng xuất" is refused even though its signature is still valid.
    if ((await verifySession(session, signingKey, cred.tagSource, now)) && !(await isRevoked(env.DB, session))) {
      return authorize(context, next, ownerUser());
    }
    // Staff account: v2 token bound to that row's password hash; the row must
    // still be active, so deactivating someone takes effect on their next click.
    const uid = staffSessionUid(session);
    if (uid !== null) {
      let row = null;
      try {
        row = await getActiveStaffAuth(env.DB, uid);
      } catch {
        row = null; // admin_users not migrated yet → no staff logins
      }
      if (row && (await verifyStaffSession(session, signingKey, uid, row.password_hash, now)) && !(await isRevoked(env.DB, session))) {
        return authorize(context, next, toAdminUser(row));
      }
    }
    // Not authenticated: humans go to the login form, API callers get 401.
    if (path.startsWith('/api/')) {
      return new Response('Authentication required.', { status: 401 });
    }
    return context.redirect('/login', 303);
  }

  // 3. Cloudflare Access. The edge injects a signed JWT into the origin request.
  //    We ALWAYS verify its signature (against the team JWKS) — the header is
  //    otherwise trivially forgeable against the public *.workers.dev origin,
  //    which bypasses the edge Access app bound to your custom hostname. So
  //    Access mode REQUIRES CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD; without both we
  //    fail closed rather than trust an unverifiable header.
  const access = accessGateDecision(
    context.request.headers.get('Cf-Access-Jwt-Assertion'),
    env.CF_ACCESS_TEAM_DOMAIN,
    env.CF_ACCESS_AUD,
  );
  if (access.action === 'deny') {
    return new Response(access.message, { status: 403 });
  }
  if (access.action === 'verify') {
    let identity = null;
    try {
      identity = await verifyAccessJwt(access.token, {
        teamDomain: access.teamDomain,
        aud: access.aud,
      });
    } catch {
      identity = null; // JWKS unreachable etc. → fail closed
    }
    if (identity) {
      context.locals.adminEmail = identity.email;
      return authorize(context, next, ownerUser(identity.email || undefined));
    }
    return new Response('Invalid Access token.', { status: 403 });
  }

  // 4. Bootstrap (first run): no admin password and no Access configuration. The
  //    setup wizard is open so the operator can create the password — which trips
  //    step 2 and locks the door. Everything else under /admin bounces to setup;
  //    admin APIs get 401. (Set the password promptly, or front /admin with
  //    Cloudflare Access, to close this window. See README → Admin auth.)
  if (path === '/admin/setup') return next();
  if (path.startsWith('/api/')) {
    return new Response('Admin not set up yet — complete /admin/setup first.', { status: 401 });
  }
  return context.redirect('/admin/setup', 303);
}

/** Paths whose forms may carry cost/supplier fields (src/features/products/profile.ts). */
function carriesCostFields(pathname: string): boolean {
  // Same trailing-slash folding as routeNeed(): Astro serves `/x/` as `/x`, so
  // the guard must match both or a "/" at the end walks straight past it.
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return (
    path === '/api/admin/product-profile' ||
    path === '/api/admin/products' ||
    /^\/api\/admin\/products\/[^/]+$/.test(path)
  );
}

function forbidden(path: string, message: string): Response {
  if (path.startsWith('/api/')) return new Response(message, { status: 403 });
  const html = `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Không có quyền</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1.5rem"><h1 style="font-size:1.4rem">Không có quyền truy cập</h1><p>${message}</p><p><a href="/admin">Về trang tổng quan</a> · <a href="/admin/logout">Đăng nhập tài khoản khác</a></p></body></html>`;
  return new Response(html, { status: 403, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

/**
 * Per-area permissions + audit log, after authentication succeeded.
 * Route → area map: src/features/auth/permissions.ts (unmapped = owner only).
 * Every mutating Admin request is logged with the actor and, where the target
 * row is known, its before/after values (src/features/auth/audit.ts). Logging
 * failures are reported to Workers Logs and never fail the request.
 */
async function authorize(
  context: APIContext,
  next: MiddlewareNext,
  user: AdminUser,
): Promise<Response> {
  context.locals.adminUser = user;
  // Trailing slashes folded once here, so the permission check, the cost guard
  // and the audit target all see the path Astro will actually route.
  const path = context.url.pathname.replace(/(.)\/+$/, '$1');
  const method = context.request.method;
  if (!allowed(user, routeNeed(path, method))) {
    return forbidden(path, 'Tài khoản của bạn chưa được cấp quyền cho mục này. Hãy nhờ chủ cửa hàng tích quyền trong Admin → Nhân viên.');
  }

  const audit = shouldAudit(method, path);
  const costGuard = !can(user, 'cost') && carriesCostFields(path);
  if (!audit && !costGuard) return next();

  let form: FormData | null = null;
  // Media types are case-insensitive (RFC 9110) and the runtime parses
  // "Application/X-WWW-Form-Urlencoded" as a form, so the check must too. A body
  // headed for a cost-bearing path is always inspected, whatever it claims to be.
  const type = (context.request.headers.get('content-type') ?? '').toLowerCase();
  if (type.includes('form') || costGuard) {
    try {
      form = await context.request.clone().formData();
    } catch {
      form = null;
    }
  }
  // The cost inputs are not rendered for staff without the area, so the field
  // being present at all (even empty, which would CLEAR the stored cost) can only
  // be a hand-crafted request: refuse it rather than drop it.
  if (costGuard && form && COST_FIELDS.some((f) => form.has(f))) {
    return forbidden(path, 'Tài khoản của bạn không có quyền sửa giá vốn hoặc nguồn nhập.');
  }
  if (!audit) return next();

  let target: ReturnType<typeof auditTarget> = null;
  let before: Awaited<ReturnType<typeof snapshot>> = null;
  try {
    target = auditTarget(env.DB, path, form);
    before = await snapshot(env.DB, target);
  } catch {
    target = null;
  }
  let response: Response;
  try {
    response = await next();
  } catch (error) {
    // A handler that throws after writing (e.g. a cache purge failure) still
    // changed data: log it as a 500, then let the error surface as before.
    response = new Response(null, { status: 500 });
    await recordAudit(user, method, path, form, target, before, response);
    throw error;
  }
  await recordAudit(user, method, path, form, target, before, response);
  return response;
}

async function recordAudit(
  user: AdminUser,
  method: string,
  path: string,
  form: FormData | null,
  target: ReturnType<typeof auditTarget>,
  before: Awaited<ReturnType<typeof snapshot>>,
  response: Response,
): Promise<void> {
  try {
    const after = await snapshot(env.DB, target);
    const fields = form ? submittedFields(form.entries()) : {};
    const formAction = form ? String(form.get('_action') ?? form.get('operation') ?? '') || null : null;
    await writeAudit(env.DB, {
      user,
      method,
      path,
      action: actionLabel(path, formAction),
      target: target?.label ?? '',
      status: response.status,
      changes: changesFrom(before, after, fields),
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'admin_audit_error',
        path,
        message: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

async function route(context: APIContext, next: MiddlewareNext): Promise<Response> {
  const path = context.url.pathname;
  const productError = path.startsWith('/products/') && context.url.searchParams.has('error');

  let response = isForbiddenFormOrigin(context.request, context.url)
    ? new Response(`Cross-site ${context.request.method} form submissions are forbidden`, {
        status: 403,
      })
    : await gate(context, next);

  // Workers Caching heuristically stores headerless responses, so make every
  // response explicit: only allowlisted public successes/301s are shared.
  const cacheControl = responseCacheControl(
    path,
    response.status,
    response.headers.get('cache-control'),
    productError,
  );
  if (response.headers.get('cache-control') !== cacheControl) {
    try {
      response.headers.set('cache-control', cacheControl);
    } catch {
      // Redirect responses can have immutable headers.
      response = new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: new Headers(response.headers),
      });
      response.headers.set('cache-control', cacheControl);
    }
  }

  const cacheTags = responseCacheTags(path, response.status);
  if (cacheTags.length > 0) {
    try {
      addCacheTags(response.headers, cacheTags);
    } catch {
      // A route-specific response can have immutable headers even when its
      // Cache-Control already matched. Rebuild before adding purge metadata.
      response = new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: new Headers(response.headers),
      });
      addCacheTags(response.headers, cacheTags);
    }
  }

  return response;
}

// Response hardening for a store on a real domain. Applied to EVERY response.
const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff', // don't MIME-sniff responses
  'x-frame-options': 'DENY', // block framing (clickjacking) — nothing here is meant to be embedded
  'strict-transport-security': 'max-age=31536000; includeSubDomains', // force HTTPS for a year
  'referrer-policy': 'strict-origin-when-cross-origin', // links out never carry admin/order URLs
  // No framing, no <base> hijack, no plugins. Scripts stay unrestricted (pages use inline scripts).
  'content-security-policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  // No page here uses the camera/mic/location APIs (photo inputs use the file
  // picker, which these do not affect), so a hijacked script can't either.
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), usb=(), interest-cohort=()',
  // Isolate the window from pages it opens/that open it; popups (Zalo/Facebook
  // links) still work.
  'cross-origin-opener-policy': 'same-origin-allow-popups',
};

/** Add the security headers, rebuilding when the response's headers are immutable
 *  (e.g. a Response.redirect to a payment provider, or a Cache API hit). */
function applySecurityHeaders(headers: Headers): void {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    // A route that already sent its own, stricter policy (e.g. the order-evidence
    // viewer's `default-src 'none'`) keeps it: overwriting would silently drop
    // that protection. Only the frame/base/object baseline is appended.
    const own = k === 'content-security-policy' ? headers.get(k) : null;
    if (own?.includes('frame-ancestors')) continue; // already hardened (e.g. a cached response)
    headers.set(k, own ? `${own}; ${v}` : v);
  }
}

function withSecurityHeaders(res: Response): Response {
  try {
    applySecurityHeaders(res.headers);
    return res;
  } catch {
    const rebuilt = new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: new Headers(res.headers),
    });
    applySecurityHeaders(rebuilt.headers);
    return rebuilt;
  }
}

export const onRequest = defineMiddleware(async (context, next) => {
  return withSecurityHeaders(await route(context, next));
});
