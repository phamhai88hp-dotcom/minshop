-- Nguyệt Thư - Gốm & Decor. Demo only. No real inventory or payment.
INSERT INTO categories (name, slug, public_id) SELECT 'Bình gốm hoa nổi','hoa-noi','cat_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM categories WHERE slug='hoa-noi');
INSERT INTO categories (name, slug, public_id) SELECT 'Bình gốm men đốm','men-dom','cat_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM categories WHERE slug='men-dom');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'D01 – Bình hoa đào phình tròn','d01','Thân tròn đầy, cổ thon và cành hoa hồng nổi tạo điểm nhấn mềm mại.

**Mã sản phẩm:** D01

**Kích thước:** Cao 20 cm, miệng 5 cm (giả định), phình 21 cm.

**Chất liệu và bề mặt:** Gốm tráng men bóng, tông hồng khói loang, cành hoa đào nổi.

**Khối lượng mẫu:** 1100 g.

**Ứng dụng:** Cắm hoa khô, hoa lụa, cành ngắn. Bày bàn trà, tủ kệ hoặc làm quà tặng.

**Bảo quản:** Lau bằng khăn mềm, tránh va đập và sốc nhiệt. Chỉ dùng hoa tươi có nước sau khi kiểm tra khả năng giữ nước.

**Lưu ý demo:** Giá, chiều cao và đường kính phình lấy từ bài đăng. Miệng, khối lượng và tồn kho giả định. Chất liệu và kỹ thuật sản xuất chưa được xác nhận. Các ảnh AI chỉ minh họa, không dùng để cam kết hình dáng thực tế.

**Nguồn ảnh:** 1. Ảnh thật do cửa hàng cung cấp / 2. Ảnh AI minh họa góc nhìn / 3. Ảnh AI minh họa cách phối hoa.',339000,'vnd','demo-nguyet-thu/d01-1.webp',4,1100,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='d01');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='hoa-noi' WHERE p.slug='d01' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/d01-1.webp',0,'D01 – Bình hoa đào phình tròn – Ảnh thật do cửa hàng cung cấp','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='d01' AND p.image_key='demo-nguyet-thu/d01-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/d01-1.webp');
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/d01-2.webp',1,'D01 – Bình hoa đào phình tròn – Ảnh AI minh họa góc nhìn','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='d01' AND p.image_key='demo-nguyet-thu/d01-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/d01-2.webp');
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/d01-3.webp',2,'D01 – Bình hoa đào phình tròn – Ảnh AI minh họa cách phối hoa','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='d01' AND p.image_key='demo-nguyet-thu/d01-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/d01-3.webp');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'D02 – Bình hoa đào dáng cao','d02','Thân cao thuôn dài, cành hoa đào chạy dọc thân bình, phù hợp bố cục đứng.

**Mã sản phẩm:** D02

**Kích thước:** Cao 30 cm, miệng 7,5 cm, phình 15 cm.

**Chất liệu và bề mặt:** Gốm tráng men bóng, hồng phấn loang, hoa đào nổi.

**Khối lượng mẫu:** 1300 g.

**Ứng dụng:** Phối cành hoa lụa dáng dài, tuyết mai giả. Trang trí phòng khách hoặc bàn console.

**Bảo quản:** Lau bằng khăn mềm, tránh va đập và sốc nhiệt. Chỉ dùng hoa tươi có nước sau khi kiểm tra khả năng giữ nước.

**Lưu ý demo:** Giá và kích thước lấy từ bài đăng. Khối lượng và tồn kho giả định. Chất liệu và kỹ thuật sản xuất chưa được xác nhận. Các ảnh AI chỉ minh họa, không dùng để cam kết hình dáng thực tế.

**Nguồn ảnh:** 1. Ảnh thật do cửa hàng cung cấp / 2. Ảnh AI minh họa góc nhìn / 3. Ảnh AI minh họa cách phối hoa.',339000,'vnd','demo-nguyet-thu/d02-1.webp',3,1300,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='d02');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='hoa-noi' WHERE p.slug='d02' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/d02-1.webp',0,'D02 – Bình hoa đào dáng cao – Ảnh thật do cửa hàng cung cấp','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='d02' AND p.image_key='demo-nguyet-thu/d02-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/d02-1.webp');
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/d02-2.webp',1,'D02 – Bình hoa đào dáng cao – Ảnh AI minh họa góc nhìn','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='d02' AND p.image_key='demo-nguyet-thu/d02-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/d02-2.webp');
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/d02-3.webp',2,'D02 – Bình hoa đào dáng cao – Ảnh AI minh họa cách phối hoa','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='d02' AND p.image_key='demo-nguyet-thu/d02-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/d02-3.webp');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'D03 – Bình hoa đào men lam','d03','Miệng mở rộng, thân thuôn và nền lam xám tương phản với hoa màu hồng.

**Mã sản phẩm:** D03

**Kích thước:** Cao 26 cm, miệng 13 cm, phình 16 cm.

**Chất liệu và bề mặt:** Gốm tráng men bóng, lam xám loang, hoa đào nổi.

**Khối lượng mẫu:** 1000 g.

**Ứng dụng:** Cắm hoa khô, hoa lụa hoặc bày độc lập trên bàn tiếp khách, kệ trang trí.

**Bảo quản:** Lau bằng khăn mềm, tránh va đập và sốc nhiệt. Chỉ dùng hoa tươi có nước sau khi kiểm tra khả năng giữ nước.

**Lưu ý demo:** Giá và kích thước lấy từ bài đăng. Khối lượng và tồn kho giả định. Chất liệu và kỹ thuật sản xuất chưa được xác nhận. Các ảnh AI chỉ minh họa, không dùng để cam kết hình dáng thực tế.

**Nguồn ảnh:** 1. Ảnh thật do cửa hàng cung cấp / 2. Ảnh AI minh họa góc nhìn / 3. Ảnh AI minh họa cách phối hoa.',319000,'vnd','demo-nguyet-thu/d03-1.webp',5,1000,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='d03');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='hoa-noi' WHERE p.slug='d03' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/d03-1.webp',0,'D03 – Bình hoa đào men lam – Ảnh thật do cửa hàng cung cấp','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='d03' AND p.image_key='demo-nguyet-thu/d03-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/d03-1.webp');
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/d03-2.webp',1,'D03 – Bình hoa đào men lam – Ảnh AI minh họa góc nhìn','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='d03' AND p.image_key='demo-nguyet-thu/d03-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/d03-2.webp');
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/d03-3.webp',2,'D03 – Bình hoa đào men lam – Ảnh AI minh họa cách phối hoa','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='d03' AND p.image_key='demo-nguyet-thu/d03-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/d03-3.webp');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'H21 – Bình gốm đốm trắng dáng bí','h21','Thân dáng bí tròn cân đối, cổ thắt nhẹ, hợp phong cách mộc và tối giản.

**Mã sản phẩm:** H21

**Kích thước:** Cao 21 cm, miệng 8 cm (đọc theo ký hiệu trên ảnh), phình 18 cm (giả định).

**Chất liệu và bề mặt:** Gốm bề mặt nhám, trắng ngà đốm nâu, thân có rãnh dọc.

**Khối lượng mẫu:** 900 g.

**Ứng dụng:** Phối hoa ly, tulip hoặc cúc trang trí. Bày bàn ăn, kệ sách, góc wabi-sabi.

**Bảo quản:** Lau bằng khăn mềm, tránh va đập và sốc nhiệt. Chỉ dùng hoa tươi có nước sau khi kiểm tra khả năng giữ nước.

**Lưu ý demo:** Mã H21 là mã demo quy ước theo ảnh. Giá, đường kính phình, khối lượng và tồn kho giả định. Chất liệu và kỹ thuật sản xuất chưa được xác nhận. Các ảnh AI chỉ minh họa, không dùng để cam kết hình dáng thực tế.

**Nguồn ảnh:** 1. Ảnh thật do cửa hàng cung cấp / 2. Ảnh AI minh họa góc nhìn / 3. Ảnh phối hoa do cửa hàng cung cấp.',289000,'vnd','demo-nguyet-thu/h21-1.webp',6,900,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='h21');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='men-dom' WHERE p.slug='h21' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/h21-1.webp',0,'H21 – Bình gốm đốm trắng dáng bí – Ảnh thật do cửa hàng cung cấp','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='h21' AND p.image_key='demo-nguyet-thu/h21-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/h21-1.webp');
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/h21-2.webp',1,'H21 – Bình gốm đốm trắng dáng bí – Ảnh AI minh họa góc nhìn','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='h21' AND p.image_key='demo-nguyet-thu/h21-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/h21-2.webp');
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/h21-3.webp',2,'H21 – Bình gốm đốm trắng dáng bí – Ảnh phối hoa do cửa hàng cung cấp','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='h21' AND p.image_key='demo-nguyet-thu/h21-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/h21-3.webp');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'H18 – Bình gốm đốm trắng dáng thấp','h18','Dáng thấp gọn, thân bo mềm, cổ ngắn. Mẫu giả lập phát triển từ phong cách H21.

**Mã sản phẩm:** H18

**Kích thước:** Cao 18 cm, miệng 7 cm, phình 14 cm (giả định).

**Chất liệu và bề mặt:** Gốm men nhám trắng sữa đốm nâu, thân có rãnh dọc (thiết kế mẫu).

**Khối lượng mẫu:** 650 g.

**Ứng dụng:** Phối hoa cúc, hoa khô, cành nhỏ. Bày bàn làm việc hoặc tủ đầu giường.

**Bảo quản:** Lau bằng khăn mềm, tránh va đập và sốc nhiệt. Chỉ dùng hoa tươi có nước sau khi kiểm tra khả năng giữ nước.

**Lưu ý demo:** Sản phẩm giả lập hoàn toàn, không phải hàng có thật trong kho. Chất liệu và kỹ thuật sản xuất chưa được xác nhận. Các ảnh AI chỉ minh họa, không dùng để cam kết hình dáng thực tế.

**Nguồn ảnh:** 1. Ảnh AI thiết kế mẫu / 2. Ảnh AI minh họa góc nhìn / 3. Ảnh AI minh họa cách phối hoa.',259000,'vnd','demo-nguyet-thu/h18-1.webp',8,650,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='h18');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='men-dom' WHERE p.slug='h18' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/h18-1.webp',0,'H18 – Bình gốm đốm trắng dáng thấp – Ảnh AI thiết kế mẫu','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='h18' AND p.image_key='demo-nguyet-thu/h18-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/h18-1.webp');
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/h18-2.webp',1,'H18 – Bình gốm đốm trắng dáng thấp – Ảnh AI minh họa góc nhìn','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='h18' AND p.image_key='demo-nguyet-thu/h18-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/h18-2.webp');
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-nguyet-thu/h18-3.webp',2,'H18 – Bình gốm đốm trắng dáng thấp – Ảnh AI minh họa cách phối hoa','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='h18' AND p.image_key='demo-nguyet-thu/h18-1.webp' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-nguyet-thu/h18-3.webp');
