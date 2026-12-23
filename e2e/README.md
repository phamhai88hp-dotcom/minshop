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

# Kiểm tra web hằng ngày (chỉ đọc)

Mỗi sáng **7:00 giờ Việt Nam**, workflow **Kiểm tra web hằng ngày** mở web thật
(`minshop.eng4kid.workers.dev`, vì `gomnguyetthu.cv` chặn bot) bằng **iPhone 13** và **Pixel 7**:

- trang chủ, danh sách sản phẩm, **mọi trang sản phẩm** trong sitemap (có tên, giá, ảnh hiện được);
- trang Bài viết và **mọi bài viết**; mọi link trong web (không có link hỏng);
- trên mỗi trang: ảnh không hiện, lỗi JavaScript, trang tràn ngang trên điện thoại;
- Admin bằng tài khoản `kiemtra` (đi thẳng vào Sản phẩm, không mở trang tổng quan), rồi đọc
  `GET /api/admin/qa/health`: sản phẩm đang bán thiếu ảnh, thiếu mô tả, hết hàng; AI viết mô tả
  hoặc xử lý ảnh/video bị kẹt hay thất bại; ảnh bị AI đánh dấu chờ duyệt; bản sao lưu cũ hoặc chưa chép sang Drive.

Bot **không sửa gì**: không gửi form, không thêm giỏ hàng, không tạo sản phẩm thử.

Có vấn đề → một issue **"🔴 Kiểm tra web hằng ngày: có lỗi cần xem"** (GitHub gửi email), kèm ảnh chụp
**trang công khai** (lưu ở nhánh `kiem-tra-anh`). Lỗi giống hôm trước → không báo lại. Hết lỗi → issue tự đóng.
Không có lỗi → im lặng. "Cần sửa" làm lần chạy đỏ; "Cần biết" (ví dụ hết hàng) chỉ ghi vào issue.

Hẹn giờ nằm ở `.github/workflows/daily-web-check-schedule.yml` trên nhánh `main` (GitHub chỉ chạy lịch
từ nhánh mặc định); nó chỉ bấm chạy workflow trên `demo-vnd-ceramics`. Chạy tay: Actions → Kiểm tra web hằng ngày → Run workflow.

```sh
cd e2e && QA_BASE_URL=https://minshop.<subdomain>.workers.dev QA_ADMIN_USER=... QA_ADMIN_PASSWORD=... \
  npx playwright test -c playwright.daily.config.ts && node daily/report.mjs
```

## Bộ đánh giá tự chấm (`ux-audit/`) — PR chạy phần bị sửa, mỗi sáng chạy đủ

Máy tự chấm 0–100 cho 7 bộ: 1 tiện dụng điện thoại · 2 thẩm mỹ · 3 giao diện máy tính · 4 chức năng &
tiện dụng (làm việc thật: thêm SP, sửa giá, nhập kho, thêm/xoá danh mục, tìm đơn, mở đơn, sao chép mẫu,
báo lỗi) · 5 hiệu quả sửa code (so với nhánh gốc) · 6 bảo mật · 7 bug. Trang kiểm gồm Admin và 6 trang web khách.

**Sửa gì chạy nấy** (Hải 18/12/2026). `ux-audit/chon.mjs` đọc các file PR sửa, lần theo import để biết
trang nào dùng chúng, rồi chọn:

| Thay đổi | Chạy |
|---|---|
| Chỉ đổi chữ (tên cột, nhãn) | 1 điện thoại + 3 máy tính, chỉ các trang dùng file đó |
| Đổi giao diện (thêm cột, class, CSS, thẻ mới) | thêm 2 thẩm mỹ |
| Đổi xử lý / file mới (tính năng) | thêm 4 chức năng (chỉ việc thật của khu đó: sản phẩm, kho, danh mục, đơn) + 5 hiệu quả code |
| Đụng đăng nhập, quyền, giá vốn, đơn hàng, tải file, API, CSDL | thêm 6b tấn công giả lập (`bao-mat.yml`) |
| Thư viện, cấu hình, middleware, chính bộ kiểm thử | chạy đủ |
| Chỉ tài liệu | không chạy |

Mô tả PR chỉ được **thêm** phần: dòng `Kiểm thử thêm: thẩm mỹ, chức năng` hoặc `Kiểm thử: đầy đủ`.
Lý do từng file nằm đầu trang tóm tắt lần chạy. Bộ 7 (dò link toàn web) và bộ đầy đủ + 6b chạy mỗi sáng
sau lượt kiểm tra 6:40 (`daily-web-check.yml` gọi); bộ nào dưới 90 hoặc việc thật hỏng thì lần chạy đỏ.
Thử bộ chọn: `node --test e2e/ux-audit/chon.test.mjs`; xem PR hiện tại chọn gì: `node e2e/ux-audit/chon.mjs`.

```sh
node e2e/ux-audit/code.mjs --out /tmp/danh-gia                     # ở gốc repo: bộ 5 + phần tĩnh bộ 6, 7
cd e2e && UX_AUDIT_PASSWORD=... node ux-audit/audit.mjs --base http://localhost:8787 --out /tmp/danh-gia \
  [--write] [--compare /tmp/danh-gia-cu/danh-gia.json]               # bộ 1–4, 6, 7 → report.md
  [--suites phone,desktop] [--pages /admin/products,=/admin] [--tasks kho]   # chỉ một phần (chon.mjs đưa vào)
```

Trên GitHub: Actions → **Bộ đánh giá tự chấm (7 bộ)** → Run workflow (chấm đủ web thật); mỗi PR tự chạy
phần được chọn trên bản xem trước riêng của PR (`danhgia-pr<số>`), PR mới đẩy thì lần cũ tự huỷ. Điểm ở trang tóm tắt lần chạy. Quy tắc: chạy trên bản xem trước TRƯỚC khi xin gộp.

Mặc định chỉ đọc. `--write` mới chạy các việc có ghi (chỉ dữ liệu mang dấu QA, dọn ngay sau) và thử đăng
nhập sai 25 lần (khoá đăng nhập ~1 phút). Không chụp trang Tổng quan, Đơn hàng, Khách hàng, Lịch sử.
Chạy máy cục bộ: thêm `WORKERS_CACHE_DISABLED=1` và `NT_INVENTORY_ENABLED=1` vào `dist/server/.dev.vars`
cho giống web thật.

## Bộ 6b – Tấn công giả lập (`security/`) — PR đụng phần nhạy cảm + mỗi sáng, hoàn toàn cách ly

Ba vòng nghiệm thu bảo mật (15/12/2026) thành bài kiểm tự động. Web chạy ngay trong máy CI
(`wrangler dev` + D1 cục bộ mới tinh, 1 chủ + 9 nhân viên thử), không cần secrets, không chạm web thật.

- Vòng 1: ma trận quyền mọi trang/API Admin × GET/POST × 11 vai (khách, 9 nhân viên, chủ); SQLi; XSS mở
  bằng trình duyệt thật; CSRF. (Secrets + thư viện: phần tĩnh bộ 6 trong `ux-audit/code.mjs`.)
- Vòng 2: chiếm phiên (sửa/giả cookie, cookie sau đăng xuất), leo quyền qua "Quản lý nhân viên",
  xoá giá vốn, API nội bộ, spam chat/đặt hàng/tìm kiếm, AI, dò mật khẩu 1 IP và nhiều IP.
- Vòng 3: cả bộ chạy lại ở mỗi PR nên lỗi đã sửa không quay lại; bán hàng/kho/AI do bộ test + bộ 4;
  sao lưu + khôi phục thử D1 chạy trước MỖI lần deploy (`cloudflare-deploy.yml`, lệch 1 bảng là dừng).

```sh
npm run build && bash e2e/security/run.sh /tmp/bao-mat   # → /tmp/bao-mat/bao-mat.md, thoát 1 nếu có lỗi
```
Workflow: `.github/workflows/bao-mat.yml`. Chỉ chạy được với `localhost` (tự chặn nếu trỏ web thật).

## Bộ kiểm thử chung cho dự án khác (`kiem-thu-chung/`)

Chấm được mọi web, app web, game web; soi tĩnh Unity/Android; tìm code thừa. Skill `kiem-thu-du-an` tải thư mục
này về để chạy ở dự án khác, nên đừng đổi tên thư mục hay `chay.mjs`. Dùng chung cách đo với bộ 7 bộ
(`ux-audit/do-trang.mjs`). Hướng dẫn: `kiem-thu-chung/README.md`.
