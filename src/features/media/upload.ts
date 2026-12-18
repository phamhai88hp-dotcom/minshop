import type { D1Database } from '@cloudflare/workers-types';
import type { StorageProvider } from '../storage';
// Explicit .ts: test/integration/media.mjs loads this module through Node's type
// stripping, which does not resolve extensionless relative imports.
import { createMediaRecord, type Media } from './db.ts';
import { readImageDimensions } from './dimensions.ts';

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * SVG is deliberately absent: uploaded objects are served from the store's own
 * origin, and an SVG is a script-execution vector there.
 */
const ALLOWED = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

/** Returns a user-facing error string if the upload is invalid, else null. */
export function validateUpload(file: File): string | null {
  // Video and large camera originals belong in Drive (Admin → Nạp ảnh gốc),
  // never in R2: the free bucket holds only light web images.
  if (file.type.startsWith('video/')) {
    return 'Video không tải ở đây. Hãy dùng mục "Nạp ảnh gốc" để đưa video lên Google Drive.';
  }
  if (!ALLOWED.has(file.type)) {
    return 'Ảnh phải là JPEG, PNG, WebP hoặc GIF. Ảnh gốc khác (HEIC, RAW) hãy dùng mục "Nạp ảnh gốc".';
  }
  if (file.size > MAX_BYTES) {
    return 'Ảnh phải nhỏ hơn 5 MB. Ảnh gốc lớn hãy dùng mục "Nạp ảnh gốc" để hệ thống tự tạo bản web.';
  }
  return null;
}

/**
 * What the file's first bytes say it is — never the name or the type the
 * browser declared, which an attacker controls. Null = not a supported image.
 */
export function sniffImageType(head: Uint8Array): string | null {
  const at = (sig: number[], off = 0) => sig.every((b, i) => head[off + i] === b);
  if (at([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (at([0x47, 0x49, 0x46, 0x38]) && (head[4] === 0x37 || head[4] === 0x39) && head[5] === 0x61) return 'image/gif';
  if (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}

/**
 * Byte-level check after validateUpload: the content must really be the image
 * type it was sent as. Stops a web page, SVG or program renamed to .png/.jpg
 * from landing in the public image store (it would be served as an "image" from
 * the shop's own origin). Returns a user-facing error, or null.
 */
export async function validateUploadBytes(file: File): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const real = sniffImageType(head);
  if (!real) return `"${file.name}" không phải ảnh JPEG, PNG, WebP hoặc GIF thật.`;
  if (real !== file.type) return `"${file.name}" là ảnh ${real.slice(6).toUpperCase()} nhưng mang đuôi/loại khác. Hãy lưu lại đúng định dạng rồi tải lên.`;
  return null;
}

/** validateUpload + validateUploadBytes: the one check every upload route runs. */
export async function checkUpload(file: File): Promise<string | null> {
  return validateUpload(file) ?? (await validateUploadBytes(file));
}

/**
 * Immutable per-upload key. Never reuse one: /images/* is served immutable.
 *
 * Twenty hex characters, not a UUID, because Cloudflare's observability pipeline
 * redacts any run of ID characters in a request URL that reads like a
 * credential: 32 or more hex digits, or 21+ characters mixing upper, lower and
 * digits. A UUID is 32 hex digits (the dashes count as separators, not breaks),
 * so every image request logged as `GET /images/media/REDACTED.webp` and there
 * was no way to tell which file a 404 or a slow response belonged to. Twenty
 * characters sits below both thresholds and cannot match either rule.
 *
 * 10 random bytes rather than a truncated UUID: a v4 UUID spends 6 of its bits
 * on the version and variant fields, so its first 20 hex characters carry 74
 * bits. Asking for the bytes directly gives the full 80 and skips unpicking the
 * dashes. Image keys are public and non-secret, but they should still be
 * unguessable enough that an unpublished product's image cannot be enumerated.
 *
 * Keep this at 20 or fewer characters. Anything longer risks tripping the
 * redaction rule again, and objects already written keep their old keys, so the
 * fix is never retroactive.
 */
export function mediaKeyFor(file: File): string {
  const ext = ALLOWED.get(file.type) ?? 'bin';
  const id = crypto.getRandomValues(new Uint8Array(10));
  return `media/${[...id].map((b) => b.toString(16).padStart(2, '0')).join('')}.${ext}`;
}

/**
 * Store a (pre-validated) file and record it in the library.
 *
 * The object is written before the row so a failure never leaves a row pointing
 * at a missing object — the reverse order would show a broken image everywhere
 * the media was used. If the insert then fails we delete the object we just
 * wrote, so the failure costs an orphan at worst. `originalName` is passed in
 * because the optimizer replaces the File and its name.
 */
export async function uploadMedia(
  db: D1Database,
  storage: StorageProvider,
  file: File,
  originalName: string,
): Promise<Media> {
  const key = mediaKeyFor(file);
  // One read of the bytes, used for both the upload and the header parse. `file`
  // is already the OPTIMIZED file — every caller passes optimizeUpload(file) —
  // so these dimensions describe the object actually stored, not the original.
  const buffer = await file.arrayBuffer();
  await storage.put(key, buffer, file.type);
  const dimensions = readImageDimensions(new Uint8Array(buffer));
  try {
    return await createMediaRecord(db, {
      image_key: key,
      original_name: originalName,
      mime_type: file.type,
      size_bytes: file.size,
      width: dimensions?.width ?? null,
      height: dimensions?.height ?? null,
    });
  } catch (err) {
    try {
      await storage.delete(key);
    } catch (cleanupErr) {
      // The row never existed, so nothing references this object; log the key
      // so it can be swept manually rather than failing the request twice.
      console.error(
        JSON.stringify({
          event: 'media_orphan_after_failed_insert',
          key,
          message: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
        }),
      );
    }
    throw err;
  }
}
