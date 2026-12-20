// Floating contact buttons (Zalo, Facebook) on the storefront.
// Admin types a phone and a Fanpage link; these turn them into safe links,
// or null when the value is not usable (the button is then hidden).

/** Vietnamese phone → https://zalo.me/<digits>. Accepts spaces, dots, dashes, +84. */
export function zaloLink(raw: string | null | undefined): string | null {
  let digits = String(raw ?? '').replace(/[\s.\-()]/g, '');
  if (digits.startsWith('+84')) digits = '0' + digits.slice(3);
  else if (/^84\d{9}$/.test(digits)) digits = '0' + digits.slice(2);
  return /^0\d{9}$/.test(digits) ? `https://zalo.me/${digits}` : null;
}

const FB_HOSTS = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.com', 'www.fb.com', 'm.me']);

/** Fanpage link → normalised https URL on a Facebook host, or null. */
export function facebookLink(raw: string | null | undefined): string | null {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (!FB_HOSTS.has(u.hostname.toLowerCase()) || u.pathname.length < 2) return null;
    u.protocol = 'https:';
    return u.href;
  } catch {
    return null;
  }
}

/** TikTok channel: "@ten", "tiktok.com/@ten" or a full link → https://www.tiktok.com/@ten. */
export function tiktokLink(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim();
  const m = /^(?:(?:https?:\/\/)?(?:www\.|m\.)?tiktok\.com\/)?@([A-Za-z0-9_.]{2,24})\/?(?:\?.*)?$/.exec(s);
  return m ? `https://www.tiktok.com/@${m[1]}` : null;
}

/** Phone for the "Gọi điện" button → tel:<digits>, same spellings as zaloLink. */
export function phoneLink(raw: string | null | undefined): string | null {
  const z = zaloLink(raw);
  return z ? `tel:${z.slice('https://zalo.me/'.length)}` : null;
}

const MAPS_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl', 'maps.google.com', 'www.google.com', 'google.com']);

/** Google Maps link for "Chỉ đường"; share links lose their tracking query. */
export function mapsLink(raw: string | null | undefined): string | null {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    if (!MAPS_HOSTS.has(host)) return null;
    // google.com and goo.gl also serve non-map pages: only their /maps paths count.
    if ((host.endsWith('google.com') && host !== 'maps.google.com') || host === 'goo.gl') {
      if (!u.pathname.startsWith('/maps')) return null;
    } else if (u.pathname.length < 2) return null;
    u.protocol = 'https:';
    if (host === 'maps.app.goo.gl') u.search = '';
    return u.href;
  } catch {
    return null;
  }
}

/** Pages where the buttons would cover the order/pay/send buttons. */
export function hideContactOn(pathname: string): boolean {
  return /^\/(cart|checkout|pay|dat-hang|lien-he)(\/|$)/.test(pathname);
}
