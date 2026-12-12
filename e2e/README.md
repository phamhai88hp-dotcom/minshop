# Kiểm tra Admin sau mỗi deploy (end-to-end)

Mỗi lần đẩy code lên `demo-vnd-ceramics`, workflow **Deploy gomnguyetthu.cv**:

1. tải bản mới lên Cloudflare dưới dạng **bản xem trước, chưa lên web** (`https://qa-minshop.<subdomain>.workers.dev`);
2. chạy các luồng chính của Admin trên đó bằng trình duyệt cỡ điện thoại (**iPhone 13 / Safari** và **Pixel 7 / Chrome**):
   - đăng nhập (sai mật khẩu phải báo lỗi, đúng thì vào được);
   - Thêm sản phẩm mới: AI đọc mô tả và điền form, chọn ảnh + video `.mov`, bấm **Thêm sản phẩm mới** phải lưu được;
   - sản phẩm thử không hiện cho khách (trang sản phẩm, danh sách, tìm kiếm, sitemap, API);
   - Nạp ảnh gốc: tải một ảnh lên Google Drive (bỏ qua nếu Drive/Supabase chưa kết nối);
   - Lưu cấu hình ở Thiết lập kết nối: key sai phải báo lỗi, lưu không đổi gì phải thành công;
   - không có lỗi JavaScript nào trên trang;
3. chỉ khi tất cả đạt mới cho bản đó lên web thật. Có lỗi thì workflow **đỏ** và web giữ nguyên bản cũ.

Kết quả từng luồng nằm ở trang tóm tắt của lần chạy workflow; ảnh chụp màn hình lúc lỗi nằm ở artifact `e2e-screenshots` (giữ 5 ngày).

## Dữ liệu thử

Mỗi sản phẩm thử có đủ 3 dấu: mã bắt đầu `QA-E2E-`, tên bắt đầu `[QA tự động]`, và **không đăng bán**.
Sau mỗi lần chạy (đạt hay lỗi) `global-teardown.ts` gọi `POST /api/admin/qa/cleanup`, xóa sản phẩm thử,
ảnh của nó, mã SKU, hồ sơ, ghi chú, bản nháp AI, file gốc trên Drive và ảnh tạm. Lệnh dọn từ chối mọi sản phẩm
thiếu một trong 3 dấu, nên không thể đụng tới sản phẩm thật. Dòng dữ liệu trên Supabase được xóa qua hàm
`nt_qa_purge` (`supabase/qa/nt_qa_purge.sql`, cài một lần).

## Tài khoản kiểm tra

Một tài khoản nhân viên riêng, chỉ có quyền **Sản phẩm & danh mục** và **Ảnh** (không xem được đơn hàng, khách hàng,
cài đặt). Tên đăng nhập và mật khẩu nằm trong GitHub secrets `QA_ADMIN_USER`, `QA_ADMIN_PASSWORD`.
Chưa có hai secrets này thì workflow bỏ qua bước kiểm tra (có cảnh báo) và deploy như cũ.

Turnstile ở trang đăng nhập phải tắt, nếu không bot không đăng nhập được (bài kiểm tra sẽ báo rõ).

## Chạy tay

```sh
cd e2e && npm ci && npx playwright install chromium webkit
QA_BASE_URL=https://minshop.<subdomain>.workers.dev QA_ADMIN_USER=... QA_ADMIN_PASSWORD=... npx playwright test
```

Trên máy dev không có khóa AI: thêm `QA_LOCAL_NO_AI=1` để bỏ bước AI điền form.
