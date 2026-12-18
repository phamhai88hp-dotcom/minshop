import { describe, it, expect } from 'vitest';
import { validateUpload, mediaKeyFor, sniffImageType, validateUploadBytes } from './upload';
import { mediaUrl } from './url';

const file = (type: string, size: number, name = 'photo.png') =>
  new File([new Uint8Array(size)], name, { type });

describe('validateUpload', () => {
  it('accepts the four supported raster types', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/gif']) {
      expect(validateUpload(file(type, 1024))).toBeNull();
    }
  });

  it('rejects SVG, which would execute script from the store origin', () => {
    expect(validateUpload(file('image/svg+xml', 1024))).toMatch(/JPEG|PNG|WebP|GIF/);
  });

  it('rejects non-images', () => {
    expect(validateUpload(file('application/pdf', 1024))).toMatch(/JPEG|PNG|WebP|GIF/);
  });

  it('rejects files over 5 MB', () => {
    expect(validateUpload(file('image/png', 5 * 1024 * 1024 + 1))).toMatch(/5 MB/);
    expect(validateUpload(file('image/png', 5 * 1024 * 1024))).toBeNull();
  });
});

describe('mediaKeyFor', () => {
  it('namespaces under media/ with an extension matching the type', () => {
    expect(mediaKeyFor(file('image/webp', 1))).toMatch(/^media\/[0-9a-f]{20}\.webp$/);
    expect(mediaKeyFor(file('image/jpeg', 1))).toMatch(/^media\/[0-9a-f]{20}\.jpg$/);
  });

  it('never reuses a key, so /images/* can stay immutable', () => {
    const same = file('image/png', 1, 'same-name.png');
    expect(mediaKeyFor(same)).not.toBe(mediaKeyFor(same));
  });

  // Cloudflare's observability pipeline replaces any run of ID characters in a
  // request URL that reads like a credential — 32+ hex digits, or 21+ characters
  // mixing upper, lower and digits. A key above either line logs as
  // `/images/media/REDACTED.webp` and cannot be traced back to a file. This is
  // the guard against someone lengthening the key and quietly losing that.
  it('stays under the length Cloudflare redacts from request logs', () => {
    const id = mediaKeyFor(file('image/webp', 1)).slice('media/'.length).split('.')[0];
    expect(id.length).toBeLessThanOrEqual(20);
    expect(id).toMatch(/^[0-9a-f]+$/); // no uppercase: also below the base64 rule
  });
});

describe('mediaUrl', () => {
  it('serves through the Worker route by default', () => {
    expect(mediaUrl('media/abc.webp')).toBe('/images/media/abc.webp');
  });

  it('uses the configured image origin when one is set', () => {
    expect(mediaUrl('media/abc.webp', 'https://images.example.com')).toBe(
      'https://images.example.com/media/abc.webp',
    );
  });

  it('produces the same URL for legacy product keys', () => {
    expect(mediaUrl('products/old.jpg')).toBe('/images/products/old.jpg');
  });
});

describe('sniffImageType / validateUploadBytes (file độc đội lốt ảnh)', () => {
  const bytes = (...b: number[]): Uint8Array<ArrayBuffer> => new Uint8Array([...b, ...new Array(16).fill(0)]);
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  it('nhận đúng 4 loại ảnh theo byte đầu', () => {
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffImageType(bytes(...PNG))).toBe('image/png');
    expect(sniffImageType(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe('image/gif');
    expect(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50))).toBe('image/webp');
  });
  it('không nhận HTML, SVG, file chạy, RIFF không phải WebP', () => {
    const t = (s: string) => new TextEncoder().encode(s.padEnd(16, ' '));
    expect(sniffImageType(t('<!doctype html>'))).toBeNull();
    expect(sniffImageType(t('<svg onload=x>'))).toBeNull();
    expect(sniffImageType(bytes(0x4d, 0x5a, 0x90, 0))).toBeNull();
    expect(sniffImageType(t('RIFF....WAVEfmt '))).toBeNull();
  });
  it('từ chối HTML khai là PNG và PNG khai là JPEG; nhận PNG thật', async () => {
    const f = (b: Uint8Array<ArrayBuffer>, type: string, name = 'a.png') => new File([b], name, { type });
    expect(await validateUploadBytes(f(new TextEncoder().encode('<html><script>x</script>'), 'image/png'))).toMatch(/không phải ảnh/);
    expect(await validateUploadBytes(f(bytes(...PNG), 'image/jpeg', 'a.jpg'))).toMatch(/PNG/);
    expect(await validateUploadBytes(f(bytes(...PNG), 'image/png'))).toBeNull();
  });
});
