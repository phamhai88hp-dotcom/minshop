-- Demo only: fictional ceramics, VND prices and reference photographs and fictional specifications.
INSERT INTO categories (name, slug, public_id) SELECT 'Gốm trang trí','gom-trang-tri','cat_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM categories WHERE slug='gom-trang-tri');
INSERT INTO categories (name, slug, public_id) SELECT 'Ấm chén','am-chen','cat_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM categories WHERE slug='am-chen');
INSERT INTO categories (name, slug, public_id) SELECT 'Bát đĩa','bat-dia','cat_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM categories WHERE slug='bat-dia');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'Bình gốm men lam','binh-men-lam','Bình trang trí dáng tròn, họa tiết xanh lam trên nền sáng.

**Thông số mẫu:** Cao 24 cm, đường kính thân 18 cm, miệng 8 cm.

**Ứng dụng:** Trang trí kệ, bàn trà hoặc cắm hoa khô.

**Bảo quản:** lau nhẹ bằng khăn mềm, tránh va đập và sốc nhiệt. Chưa xác nhận an toàn tiếp xúc thực phẩm hoặc dùng lò vi sóng.

**Lưu ý:** thông số, giá và tồn kho là giả lập. Ảnh chụp hiện vật tham khảo, không phải hàng đang bán. [Nguồn ảnh CC0 – Daderot](https://commons.wikimedia.org/wiki/File:Vase%2C_white_glaze_ceramic_with_cobalt_blue_patterns_-_Early_Le_dynasty%2C_15th_century_AD_-_Vietnam_National_Museum_of_Fine_Arts_-_Hanoi%2C_Vietnam_-_DSC05375.JPG).',450000,'vnd','demo-ceramics/binh-men-lam.svg',3,1200,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='binh-men-lam');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='gom-trang-tri' WHERE p.slug='binh-men-lam' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-ceramics/binh-men-lam.svg',0,'Bình gốm men lam – ảnh chụp tham khảo','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='binh-men-lam' AND p.image_key='demo-ceramics/binh-men-lam.svg' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-ceramics/binh-men-lam.svg');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'Ấm trà men ngọc','am-tra-men-ngoc','Ấm dáng thấp, lấy cảm hứng từ men xanh ngọc.

**Thông số mẫu:** Cao 10 cm, ngang 17 cm (cả quai và vòi), dung tích 450 ml.

**Ứng dụng:** Bày bàn trà, phối bộ ấm chén hoặc làm quà tặng.

**Bảo quản:** lau nhẹ bằng khăn mềm, tránh va đập và sốc nhiệt. Chưa xác nhận an toàn tiếp xúc thực phẩm hoặc dùng lò vi sóng.

**Lưu ý:** thông số, giá và tồn kho là giả lập. Ảnh chụp hiện vật tham khảo, không phải hàng đang bán. [Nguồn ảnh CC0 – Daderot](https://commons.wikimedia.org/wiki/File:Teapot%2C_celadon_glaze_ceramic_-_L%C3%BD_dynasty%2C_11th-12th_century_AD_-_Vietnam_National_Museum_of_Fine_Arts_-_Hanoi%2C_Vietnam_-_DSC05386.JPG).',380000,'vnd','demo-ceramics/am-tra-men-ngoc.svg',5,650,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='am-tra-men-ngoc');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='am-chen' WHERE p.slug='am-tra-men-ngoc' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-ceramics/am-tra-men-ngoc.svg',0,'Ấm trà men ngọc – ảnh chụp tham khảo','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='am-tra-men-ngoc' AND p.image_key='demo-ceramics/am-tra-men-ngoc.svg' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-ceramics/am-tra-men-ngoc.svg');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'Bát gốm men kem','bat-men-kem','Bát dáng mở, tông trắng ngà.

**Thông số mẫu:** Đường kính miệng 15 cm, cao 6 cm, dung tích 500 ml.

**Ứng dụng:** Phối bộ bát đĩa, trưng bày bàn ăn mẫu.

**Bảo quản:** lau nhẹ bằng khăn mềm, tránh va đập và sốc nhiệt. Chưa xác nhận an toàn tiếp xúc thực phẩm hoặc dùng lò vi sóng.

**Lưu ý:** thông số, giá và tồn kho là giả lập. Ảnh chụp hiện vật tham khảo, không phải hàng đang bán. [Nguồn ảnh CC0 – Daderot](https://commons.wikimedia.org/wiki/File:Big_bowl%2C_ivory_white_glaze_ceramic_-_L%C3%BD_dynasty%2C_11th-12th_century_AD_-_Vietnam_National_Museum_of_Fine_Arts_-_Hanoi%2C_Vietnam_-_DSC05382.JPG).',95000,'vnd','demo-ceramics/bat-men-kem.svg',20,350,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='bat-men-kem');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='bat-dia' WHERE p.slug='bat-men-kem' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-ceramics/bat-men-kem.svg',0,'Bát gốm men kem – ảnh chụp tham khảo','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='bat-men-kem' AND p.image_key='demo-ceramics/bat-men-kem.svg' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-ceramics/bat-men-kem.svg');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'Cốc gốm men nâu','coc-gom-nau','Cốc có quai, màu đất nâu đỏ, phong cách mộc.

**Thông số mẫu:** Cao 9 cm, đường kính 8 cm, dung tích 300 ml.

**Ứng dụng:** Bày góc cà phê, phối quà tặng hoặc trang trí.

**Bảo quản:** lau nhẹ bằng khăn mềm, tránh va đập và sốc nhiệt. Chưa xác nhận an toàn tiếp xúc thực phẩm hoặc dùng lò vi sóng.

**Lưu ý:** thông số, giá và tồn kho là giả lập. Ảnh chụp hiện vật tham khảo, không phải hàng đang bán. [Nguồn ảnh CC0 – Daderot](https://commons.wikimedia.org/wiki/File:Mug%2C_David_%26_John_Philip_Elers%2C_Staffordshire%2C_England%2C_1693-1698%2C_unglazed_red_stoneware%2C_HD_96.032_-_Flynt_Center_of_Early_New_England_Life_-_Deerfield%2C_Massachusetts_-_DSC04694_(cropped).jpg).',120000,'vnd','demo-ceramics/coc-gom-nau.svg',12,300,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='coc-gom-nau');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='am-chen' WHERE p.slug='coc-gom-nau' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-ceramics/coc-gom-nau.svg',0,'Cốc gốm men nâu – ảnh chụp tham khảo','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='coc-gom-nau' AND p.image_key='demo-ceramics/coc-gom-nau.svg' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-ceramics/coc-gom-nau.svg');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'Đĩa gốm men lam','dia-men-lam','Đĩa tròn, họa tiết thực vật màu lam trên nền sáng.

**Thông số mẫu:** Đường kính 24 cm, cao 3 cm.

**Ứng dụng:** Trưng bày trên giá đĩa hoặc phối bàn ăn mẫu.

**Bảo quản:** lau nhẹ bằng khăn mềm, tránh va đập và sốc nhiệt. Chưa xác nhận an toàn tiếp xúc thực phẩm hoặc dùng lò vi sóng.

**Lưu ý:** thông số, giá và tồn kho là giả lập. Ảnh chụp hiện vật tham khảo, không phải hàng đang bán. [Nguồn ảnh CC0 – Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Plate_with_Vegetal_Design.jpg).',180000,'vnd','demo-ceramics/dia-men-lam.svg',8,500,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='dia-men-lam');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='bat-dia' WHERE p.slug='dia-men-lam' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-ceramics/dia-men-lam.svg',0,'Đĩa gốm men lam – ảnh chụp tham khảo','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='dia-men-lam' AND p.image_key='demo-ceramics/dia-men-lam.svg' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-ceramics/dia-men-lam.svg');
INSERT INTO products (name,slug,description,price_cents,currency,image_key,stock,weight_grams,requires_shipping,public_id) SELECT 'Lọ hoa men trắng','lo-hoa-men-trang','Lọ dáng cao, lấy cảm hứng từ gốm men trắng.

**Thông số mẫu:** Cao 28 cm, đường kính thân 13 cm, miệng 5 cm.

**Ứng dụng:** Cắm hoa khô, trang trí bàn làm việc hoặc kệ sách.

**Bảo quản:** lau nhẹ bằng khăn mềm, tránh va đập và sốc nhiệt. Chưa xác nhận an toàn tiếp xúc thực phẩm hoặc dùng lò vi sóng.

**Lưu ý:** thông số, giá và tồn kho là giả lập. Ảnh chụp hiện vật tham khảo, không phải hàng đang bán. [Nguồn ảnh CC0 – Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Yuan_White_Glaze_Porcelain_Vase.jpg).',320000,'vnd','demo-ceramics/lo-hoa-men-trang.svg',1,900,1,'prod_' || lower(substr(hex(randomblob(10)),1,10)) WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug='lo-hoa-men-trang');
INSERT INTO product_categories (product_id,category_id) SELECT p.id,c.id FROM products p JOIN categories c ON c.slug='gom-trang-tri' WHERE p.slug='lo-hoa-men-trang' AND NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=c.id);
INSERT INTO product_images (product_id,image_key,position,alt,public_id) SELECT p.id,'demo-ceramics/lo-hoa-men-trang.svg',0,'Lọ hoa men trắng – ảnh chụp tham khảo','pimg_' || lower(substr(hex(randomblob(10)),1,10)) FROM products p WHERE p.slug='lo-hoa-men-trang' AND p.image_key='demo-ceramics/lo-hoa-men-trang.svg' AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id=p.id AND pi.image_key='demo-ceramics/lo-hoa-men-trang.svg');
