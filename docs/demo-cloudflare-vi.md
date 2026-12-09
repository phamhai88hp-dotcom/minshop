# Triển khai demo Minshop (chưa nghiệm thu Cloudflare)

Nhánh `demo-vnd-ceramics`. Không đổi tên repository hay Worker hiện có. Không ghi đè dữ liệu thật.

1. Dùng GitHub Codespaces trên nhánh này (hoặc máy có Node.js 22).
2. Chạy `node --experimental-strip-types scripts/check-ceramics-demo.mjs` để kiểm tra nhanh dữ liệu, tiền và liên kết ảnh.
3. Chạy `npm ci`, `npm ci --prefix mcp`, rồi `npm run verify` để kiểm thử đầy đủ. Nếu lỗi thì dừng, không triển khai. Baseline/fixture tiếng Anh và USD của upstream có thể cần điều chỉnh để phản ánh bản tiếng Việt.
4. Sau khi test đạt, đăng nhập Cloudflare qua `npx wrangler login`. Chỉ khi chắc chắn chưa có tài nguyên trùng tên, mới dùng script gốc `npm run provision:cf minshop` để tạo instance mới. Nếu Worker hoặc database minshop đã tồn tại, dừng và kiểm tra binding/ID hiện tại, không chạy provision lại. Script tạo D1 + 2 R2 buckets thật và có thể phát sinh phí vượt hạn mức.
5. Bảo vệ /admin và /api/admin bằng Cloudflare Access trước khi công khai hoặc thiết lập mật khẩu admin an toàn trước lần đầu truy cập công khai. Script gốc có cửa sổ bootstrap công khai, nên chưa đạt yêu cầu an toàn để triển khai không giám sát.
6. Chọn nạp danh mục thử nghiệm ở /admin/setup khi kho còn trống. Không bật Stripe/Lightning/Email thật. Chỉ test với dữ liệu giả.

Ảnh demo Nguyệt Thư gồm 15 tệp WebP, cần upload vào public/demo-nguyet-thu trước khi chạy test/build. Xem docs/demo-nguyet-thu.md. Không dùng danh mục Wikimedia cũ. Kiểm tra ảnh hiển thị và thông tin sản phẩm sau khi deploy.

Chưa có Cloudflare credentials trong ChatGPT, chưa có lượt GitHub Actions, chưa có URL web thực tế.
