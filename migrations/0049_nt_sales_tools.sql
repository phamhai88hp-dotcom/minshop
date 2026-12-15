-- Nguyet Thu sales tools (additive only).
--
-- 1. Order requests: what a shopper sends from the public /dat-hang form.
--    A request is NOT an order: it holds no stock and changes nothing. The
--    owner calls the customer, then turns it into an order through
--    "Nhập đơn ngoài" (one click, prefilled), or drops it. Prices in `lines`
--    are the server's prices at the time of the request, never the shopper's.
--    Requests not turned into orders are deleted after 30 days (cron).
CREATE TABLE IF NOT EXISTS nt_order_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  state TEXT NOT NULL DEFAULT 'new' CHECK(state IN ('new','done','dropped')),
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  province TEXT NOT NULL,
  ward TEXT NOT NULL DEFAULT '',
  street TEXT NOT NULL,
  lines TEXT NOT NULL,              -- JSON [{item_id, sku, name, qty, price}]
  subtotal_vnd INTEGER NOT NULL CHECK(subtotal_vnd >= 0),
  payment TEXT NOT NULL CHECK(payment IN ('cod','bank')),
  channel TEXT NOT NULL CHECK(channel IN ('facebook','zalo','tiktok','shopee','offline','other')),
  note TEXT NOT NULL DEFAULT '',
  order_public_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS nt_order_requests_state ON nt_order_requests(state, id DESC);
CREATE INDEX IF NOT EXISTS nt_order_requests_phone ON nt_order_requests(phone, created_at);

-- 2. Reply templates for Messenger/Zalo/TikTok, edited in Admin.
CREATE TABLE IF NOT EXISTS nt_reply_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grp TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Starter set, only when the table is empty. Words in [ngoặc vuông] are for the
-- owner to fill in once (bank account, shipping fee...): nothing is invented.
INSERT INTO nt_reply_templates(grp,title,body,position)
SELECT column1,column2,column3,column4 FROM (VALUES
  ('Giá','Báo giá','Dạ {ten} (mã {ma}) giá {gia} ạ. Shop còn {ton} sản phẩm. Anh/chị xem thêm ảnh và thông số ở đây: {link}',10),
  ('Kích thước','Kích thước','Dạ {ten} cao {cao}, miệng {mieng}, thân rộng {than} ạ. Anh/chị cần so với chỗ đặt thì shop chụp thêm ảnh cạnh vật quen thuộc cho mình xem nhé.',20),
  ('Màu & men','Màu men','Dạ {ten} là {men} ạ. Màu men thật có thể đậm nhạt nhẹ theo ánh sáng màn hình, mỗi chiếc nung ra hơi khác nhau một chút nên rất riêng ạ.',30),
  ('Dáng & kỹ thuật','Kỹ thuật làm','Dạ {ten} làm theo kỹ thuật {ky_thuat} ạ. Anh/chị muốn xem cận chi tiết hoa văn thì shop quay video gửi mình nhé.',40),
  ('Phí ship','Phí ship','Dạ phí ship về [tỉnh] khoảng [số tiền] ạ, hàng được đóng gói chống vỡ nhiều lớp. Shop báo phí chính xác khi lên đơn ạ.',50),
  ('Thanh toán','Chuyển khoản / COD','Dạ mình có thể nhận hàng rồi trả tiền (COD) hoặc chuyển khoản trước: [ngân hàng] - [số tài khoản] - [tên chủ tài khoản], nội dung: tên + SĐT ạ.',60),
  ('Đổi trả','Hàng vỡ khi nhận','Dạ anh/chị quay video lúc mở hộp giúp shop. Nếu hàng vỡ do vận chuyển, shop [gửi lại sản phẩm mới / hoàn tiền] trong [số ngày] ngày ạ.',70),
  ('Chốt đơn','Gửi link đặt hàng','Dạ anh/chị điền thông tin nhận hàng ở link này giúp shop, shop gọi xác nhận rồi gửi hàng ngay ạ: {link_dat}',80),
  ('Chốt đơn','Xác nhận đơn','Dạ shop xác nhận đơn {ten} x [số lượng], tổng [số tiền] (đã gồm ship). Shop gửi hàng trong [số ngày] ngày, có mã vận đơn shop báo mình ạ.',90),
  ('Ảnh thêm','Hẹn gửi ảnh/video','Dạ anh/chị đợi shop chút, shop chụp thêm ảnh thật và quay video {ten} gửi mình ngay ạ.',100)
) WHERE NOT EXISTS (SELECT 1 FROM nt_reply_templates);

-- 3. How an order entered outside the web ended. NULL = still open.
ALTER TABLE nt_external_orders ADD COLUMN outcome TEXT CHECK(outcome IN ('done','canceled','returned','broken'));
ALTER TABLE nt_external_orders ADD COLUMN outcome_at TEXT;
