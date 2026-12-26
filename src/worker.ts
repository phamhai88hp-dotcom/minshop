import { handle } from '@astrojs/cloudflare/handler';
import { env } from 'cloudflare:workers';
import { sweepStaleNotifications } from './features/email/outbox';
import { releaseExpiredReservations } from './features/orders/reservations';
import { getSetting } from './features/settings/db';
import { processNextImage } from './features/integrations/nt-processor';
import { processNextDraft } from './features/integrations/nt-content';
import { processNextFacebookPost } from './features/integrations/nt-facebook';
import { processNextVideo } from './features/integrations/nt-video-frames';
import { organizeDriveLibrary } from './features/integrations/nt-drive-library';
import { processNextClip } from './features/integrations/nt-video-clip';
import { syncOrdersSheet } from './features/integrations/nt-orders-sheet';
import { mirrorLatestBackupToDrive } from './features/integrations/nt-backup-drive';
import { purgeOldChats } from './features/chat/chat';
import { purgeOldRequests } from './features/orders/requests';
import { syncEvidenceToDrive } from './features/orders/external';

/**
 * Worker entrypoint.
 *
 * `fetch` is Astro's, unchanged — this file exists only so the Worker can also
 * export `scheduled`. (Astro's adapter generates the entry otherwise; the
 * wrangler `main` pointing here is what swaps it. See the Cloudflare adapter's
 * custom-entrypoint docs.)
 *
 * WHY a cron at all: every recurring job in minshop was previously driven by
 * incoming traffic — the notification sweep piggybacks on live settlements, and
 * expired inventory holds are released by the NEXT shopper's reservation. That
 * inverts the risk: the quieter the store, the longer a failed confirmation
 * email goes unretried and the longer sold-out-looking stock stays locked. A
 * store with one order a day could sit a full day in that state.
 *
 * Everything here is idempotent and bounded, because a cron can overlap a live
 * request doing the same work: the notification claim is a conditional UPDATE,
 * and reservation release is guarded per row. Nothing below is exclusive to the
 * cron — it is the same code the request paths call, just on a clock.
 */
async function runScheduledSweeps(): Promise<void> {
  const db = env.DB;

  // Inventory first: it needs no configuration and it is the one that silently
  // costs sales, since held stock reads as sold out to every shopper.
  try {
    await releaseExpiredReservations(db, 50);
  } catch (err) {
    console.error('Scheduled reservation sweep failed:', err);
  }

  // Notification retry needs an origin to build order links with, and a cron
  // has no request to take one from. rememberStoreUrl records it from live
  // traffic; until a first order has flowed there is nothing queued to retry
  // anyway, so skipping is correct rather than merely safe. Never guess here —
  // a wrong origin sends real customers dead links.
  try {
    const origin = await getSetting(db, 'store_url');
    if (origin) {
      await sweepStaleNotifications(db, origin);
    }
  } catch (err) {
    console.error('Scheduled notification sweep failed:', err);
  }

  // Copy the newest backup set to the owner's Drive. No-op without the
  // BACKUPS binding or when that set is already mirrored.
  try {
    await mirrorLatestBackupToDrive();
  } catch (err) {
    console.error('Scheduled backup mirror failed:', err);
  }

  // Evidence of orders entered from Facebook/Zalo/the shop → Drive Don_hang/Bang_chung.
  try {
    await syncEvidenceToDrive(3);
  } catch (err) {
    console.error('Scheduled order evidence copy failed:', err instanceof Error ? err.message.slice(0, 60) : 'error');
  }

  // Nguyet Thu media automation: a few originals and drafts per tick, so one
  // slow Drive download or AI call never holds the cron for long. Each step is
  // lease- or claim-guarded and does nothing until Drive, Supabase, Gemini and
  // the Images binding are all configured.
  try {
    for (let i = 0; i < 3; i++) {
      const outcome = await processNextImage();
      if (outcome !== 'committed' && outcome !== 'failed') break;
    }
  } catch (err) {
    console.error('Scheduled media processing failed:', err);
  }
  // One video per tick: still frames for products that only have a video.
  try {
    await processNextVideo();
  } catch (err) {
    console.error('Scheduled video frames failed:', err);
  }
  // Short muted MP4 clip per product video (web + Drive). The free plan allows 50
  // outgoing requests per run, so the Drive library waits when a clip was made.
  let clipWork = false;
  try {
    clipWork = await processNextClip();
  } catch (err) {
    console.error('Scheduled video clip failed:', err);
  }
  // Drive kept one folder per product: move old originals, save web/fb/tiktok copies.
  try {
    if (!clipWork) await organizeDriveLibrary();
  } catch (err) {
    console.error('Scheduled Drive library failed:', err);
  }
  // Order requests that never became orders: delete after 30 days (personal data).
  try {
    await purgeOldRequests();
  } catch (err) {
    console.error('Scheduled order request purge failed:', err instanceof Error ? err.message.slice(0, 60) : 'error');
  }
  // Web chats idle for 30 days: delete (personal data).
  try {
    await purgeOldChats();
  } catch (err) {
    console.error('Scheduled chat purge failed:', err instanceof Error ? err.message.slice(0, 60) : 'error');
  }
  // Hourly read-only copy of this/last month's orders to Drive (Don_hang/).
  try {
    await syncOrdersSheet();
  } catch (err) {
    console.error('Scheduled orders sheet failed:', err);
  }
  try {
    for (let i = 0; i < 2; i++) {
      if (!(await processNextDraft())) break;
    }
  } catch (err) {
    console.error('Scheduled content drafting failed:', err);
  }
  // Facebook Page: at most one product post per tick, spaced 20 minutes apart.
  try {
    await processNextFacebookPost();
  } catch (err) {
    console.error('Scheduled Facebook post failed:', err);
  }
}

export default {
  fetch: handle,

  // Each sweep catches its own errors, so one failing job never strands the
  // others. waitUntil keeps the invocation alive for the whole pass.
  scheduled(_controller, _env, ctx) {
    ctx.waitUntil(runScheduledSweeps());
  },
  // Bindings are reached through the `cloudflare:workers` env import (as every
  // other module here does), so the handler itself needs no Env generic.
} satisfies ExportedHandler<Cloudflare.Env>;
