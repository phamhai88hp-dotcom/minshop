# Nguyệt Thư — mốc bàn giao demo v1

Ngày chốt: 10/12/2026 (Việt Nam). Chủ dự án xác nhận demo đã ổn. Mốc này là bản trình diễn được chấp nhận, không phải nghiệm thu production.

## 1. Phiên bản và môi trường

- Repository: `phamhai88hp-dotcom/minshop`, nhánh phát triển `demo-vnd-ceramics`.
- Commit mã nguồn đã triển khai và CI xanh: `51815dd701d8b62de4d7aa4809b4f502808cf925`.
- Worker `minshop`: https://minshop.eng4kid.workers.dev/
- Cloudflare Worker Version ID theo log deploy: `1d6d1b1e-18f8-4c87-9b0f-142af5e14f69`.
- D1: `minshop-db`; R2: `minshop-images`, `minshop-files`. Migration mới nhất của mốc: `0041_nt_physical_counts.sql`.
- Commit bàn giao sau commit triển khai chỉ cập nhật tài liệu, không thay đổi mã chạy hoặc cấu hình production.

## 2. Phạm vi đã thực hiện

- Thương hiệu chữ HTML/CSS tiếng Việt, bố cục header gọn, tìm kiếm và tiện ích cùng hàng; 4 danh mục đầy đủ, không lặp trên catalog.
- Danh mục: Bình gốm vuốt đắp nổi, Bình gốm vuốt vẽ tay, Bình gốm khuôn vẽ tay, Bình gốm mộc.
- Danh mục seed gồm 5 mẫu D01, D02, D03, H21, H18 và 15 ảnh WebP; 6 hồ sơ ý tưởng bổ sung ở bản nháp khi khởi tạo. Đây là mô tả seed, không phải snapshot dữ liệu hiện tại do chủ cửa hàng có thể đã sửa.
- VNĐ, múi giờ Việt Nam, cấu hình giao hàng nội địa mẫu, giỏ hàng và thanh toán giả lập; không bật thu tiền thật.
- Admin: danh mục, sản phẩm, đơn hàng, khách hàng, media, nội dung, menu, vận chuyển, cài đặt, xuất CSV; xác thực mật khẩu quản trị.
- Bài viết về gốm: dùng trình soạn thảo Pages/Markdown, lọc qua tiền tố `bai-viet-`, xem trước, bản nháp, xuất bản và gỡ xuất bản. 3 bài mẫu.
- Hồ sơ SKU: định danh ổn định, thông số, kỹ thuật chế tác, men/màu, giá vốn, nguồn hàng và trạng thái xác nhận. Giá vốn/nguồn hàng chỉ trong Admin.
- Kho: sổ biến động tồn khả dụng, phiếu nhập/xuất/hoàn/hư hỏng, điều chỉnh và nhập đơn ngoài website một SKU; chống ghi trùng, kiểm tra tồn và xác nhận dữ liệu sau lưu.
- Bảng kho: SKU, Sản phẩm, Tồn tổng, Cho bán. Không có cột Đang bán; trạng thái xuất bản thuộc quản lý sản phẩm. Tồn tổng là số kiểm kê gần nhất, không suy diễn từ tồn cho bán. Khi số khả dụng thay đổi, nhắc đối chiếu lại tồn tổng.

## 3. Bằng chứng kiểm thử

| Kiểm thử | Kết quả | Log |
|---|---|---|
| CI hoàn chỉnh của commit đã triển khai | 912/912 unit, 0 lỗi TypeScript, build, D1 integration, 2 theme phụ và các job Verify thành công | [48344107118](https://github.com/phamhai88hp-dotcom/minshop/actions/runs/48344107118) |
| Deploy cuối cùng và header responsive | Thành công; desktop 1366px: header 137.3px, mobile 390px: 205.6px, tablet 768px: 189.3px. Cả / và /products không tràn, không lặp danh mục; cỡ chữ thương hiệu >= tiêu đề | [48344049677](https://github.com/phamhai88hp-dotcom/minshop/actions/runs/48344049677) |
| Kho và kiểm kê | 3/3 SQL + 3/3 phiên Admin online, dữ liệu thử đã dọn; migration 0041 thành công | [48324117939](https://github.com/phamhai88hp-dotcom/minshop/actions/runs/48324117939) |
| Danh mục CRUD | 3/3 tạo/sửa/hiển thị/xóa mẫu | [48275756486](https://github.com/phamhai88hp-dotcom/minshop/actions/runs/48275756486) |
| Bài viết | 3/3 tạo/sửa/preview/xuất bản/gỡ xuất bản, dọn mẫu | [48281105890](https://github.com/phamhai88hp-dotcom/minshop/actions/runs/48281105890) |
| Admin cơ sở | 3 phiên đăng nhập, màn hình, bảo vệ API, CSV và logout | [48265896797](https://github.com/phamhai88hp-dotcom/minshop/actions/runs/48265896797) |

Lượt 48324117939 thất bại ở kiểm tra chiều cao mobile sau khi deploy và kiểm thử kho đã thành công. Lượt 48344049677 sửa header và đạt cả 3 kích thước. Lỗi tích hợp mạng của CI 48324137175 đã không tái hiện ở CI 48344107118. Không thay đổi ngưỡng để bỏ qua lỗi.

## 4. Vận hành, sao lưu và khôi phục

- Source được lưu trong Git; nhánh checkpoint `demo-v1-stable` dùng làm mốc tham chiếu khi phát triển tiếp. Không coi Git là bản sao lưu dữ liệu kinh doanh.
- Secrets nằm trong GitHub Actions/Cloudflare, không nằm trong tài liệu hay commit. Tên Secrets đang dùng cho workflow vận hành: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `MINSHOP_ADMIN_PASSWORD`. Không đưa giá trị thật vào chat, log hay repo.
- Repo công khai: chỉ người được phép mới sửa workflow có quyền truy cập Secrets; rà soát thời hạn và quyền token. Không chạy các workflow bootstrap/reseed/reset cũ tùy tiện, không mở quyền rộng thêm.
- Trước thay đổi schema tiếp theo: sao lưu D1 và metadata/media thích hợp ở kho riêng tư, kiểm tra khả năng khôi phục. Mốc này không thực hiện sao lưu D1/R2 thật.
- Khôi phục source: đối chiếu commit triển khai trên; sử dụng đúng resource bindings và secrets hiện hữu. Không rollback schema bằng cách xóa dữ liệu. Chỉ redeploy mã đã kiểm tra tương thích với schema thực tế.
- Không tự ý chạy `provision:cf`, `reset:remote`, `destroy:cf` hoặc seed lại trên instance đang chạy. Các workflow theo từng đợt sửa chỉ là bằng chứng lịch sử, không phải mọi workflow đều phù hợp để chạy lại.

## 5. Phần còn lại và giới hạn

- Tồn tổng là snapshot kiểm kê, chưa phải sổ tồn vật lý theo giao hàng. Điều kiện Cho bán <= Tồn tổng đã kiểm thử ở form kiểm kê; các luồng nhập/hoàn/giữ hàng khác chưa được đối soát đầy đủ với snapshot đó. Không coi đây là bất biến toàn hệ thống.
- Chủ dự án hoãn logic mới về Đang giữ/Không bán. Giữ nguyên cơ chế reservation gốc của Minshop. Chưa có đa kho, đơn ngoài web nhiều dòng hàng, phân quyền nhân viên hoặc báo cáo giá vốn/lợi nhuận hoàn chỉnh.
- Không đánh dấu mọi thao tác ghi sản phẩm/media, hoàn tiền/giao hàng trên instance live là đã nghiệm thu toàn diện chỉ vì màn hình truy cập được. CI có kiểm thử tích hợp; thanh toán/giao hàng thật chưa cấu hình.
- 6 mẫu ý tưởng chưa có ảnh và thông số được duyệt cho bán thật; ảnh AI không được thay thế bằng chứng hàng thật.
- Google Drive intake, AI ảnh/video, cổng duyệt chất lượng, livestream, lịch đăng, kết nối API đa kênh, COD/VietQR và báo cáo mở rộng chưa hoàn thành. Không công bố rằng đã tự động hóa các khâu đó.
- Khu bài viết MVP chưa có metadata chuyên sâu (ảnh đại diện/tác giả/chủ đề/lịch xuất bản). Tiếp tục tận dụng editor thay vì làm CMS riêng.

## 6. Nguyên tắc phát triển tiếp

Giữ D1 là nguồn nghiệp vụ, Drive là nguồn media gốc (khi kết nối), R2 là kho phân phối nội dung đã duyệt. Các tác vụ AI/video nặng chạy ngoài request Worker. Tận dụng Minshop gốc, chỉ mở rộng khi có nhu cầu đã được kiểm chứng. Mỗi thay đổi nghiệp vụ có ít nhất ba lượt test thích hợp, kiểm thử dữ liệu và giao diện, không đánh đồng HTTP 200 với nghiệm thu.
