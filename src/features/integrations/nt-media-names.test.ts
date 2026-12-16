import { describe, expect, it } from 'vitest';
import { productFolderName, renamedLibraryFile } from './nt-media-core.mjs';

describe('Drive names follow a product code change', () => {
  it('renames library files with the new code and name, keeping kind and number', () => {
    expect(renamedLibraryFile('BT-D08-binh-gom-bat-trang-ve-tay-d08-goc-01.jpg', 'BT-D08', 'DN-022', 'Bình đắp nổi hoa trắng D08'))
      .toBe('DN-022-binh-dap-noi-hoa-trang-d08-goc-01.jpg');
    expect(renamedLibraryFile('KVT-50305-binh-gom-en-long-o-video-01.MP4', 'KVT-50305', 'KV-002', 'Bình gốm đèn lồng'))
      .toBe('KV-002-binh-gom-den-long-video-01.mp4');
  });
  it('keeps unknown names except for a leading old code', () => {
    expect(renamedLibraryFile('KVT-50305-anh.jpg', 'KVT-50305', 'KV-002', 'x')).toBe('KV-002-anh.jpg');
    expect(renamedLibraryFile('IMG_1.jpg', 'KVT-50305', 'KV-002', 'x')).toBe('IMG_1.jpg');
    expect(productFolderName('DN-022', 'Bình đắp nổi hoa trắng D08')).toBe('DN-022 - Bình đắp nổi hoa trắng D08');
  });
});
