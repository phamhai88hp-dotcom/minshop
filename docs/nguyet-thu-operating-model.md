# Nguyệt Thư — phân bổ tài nguyên và luồng công việc v2
Ngày: 2026-12-10. Trạng thái: thiết kế vận hành được chốt trong nhánh phát triển; một phần nền tảng đã thực hiện. Không phải xác nhận kết nối toàn bộ hệ thống.

## 1. Một chủ sở hữu cho mỗi loại dữ liệu
| Thành phần | Phụ trách | Không phụ trách |
|---|---|---|
| GitHub | Source, migrations, cấu hình mẫu, rubric QC, test, CI/CD theo thay đổi | Video gốc, dữ liệu khách hàng, queue runtime, secrets dạng plaintext |
| Cloudflare Workers | Website, Admin, cổng API, điều phối I/O nhẹ và cập nhật kết quả đã duyệt | Sinh ảnh/video, huấn luyện AI, worker chờ lâu |
| D1 | SKU/public_id, catalog, tồn khả dụng, snapshot kiểm kê, đơn hàng, trạng thái đang công khai | Queue AI hoặc bản sao nghiệp vụ có quyền ghi song song |
| R2 | Nội dung media đã duyệt, phiên bản phân phối cho web/kênh | Kho video thô dài hạn |
| Supabase | Metadata nguồn/phiên bản, trạng thái tác vụ, lease/retry, QC, yêu cầu xuất bản, mapping kênh, phân tích phái sinh | Tồn kho/đơn hàng có quyền ghi độc lập, lưu video gốc, GPU |
| Drive | Media gốc và các thành phẩm/staging cần giữ; quyền riêng tư | Queue hay DB nghiệp vụ |
| Máy cá nhân / compute được phép | Decode/hash/FFmpeg, inference, QC, batch processing | Web server chính, database chuẩn, job ledger duy nhất |

## 2. Luồng vận hành và trạng thái
1. Intake: một tiến trình nhẹ phát hiện thay đổi Drive theo cursor, đưa file ID/revision/hash/SKU vào Supabase. Chưa có kết nối Drive. Chọn đúng một scheduler sau khi kiểm tra OAuth và quota; ứng viên ưu tiên Cloudflare Cron cho I/O, không đồng thời thêm Supabase Cron hay GitHub Actions polling cùng nguồn.
2. Queue: PostgreSQL nt_ai.ai_jobs dùng khóa hàng, lease và tối đa 3 lần thử. Nền tảng đã được áp dụng; nt_ai.media_sources và nt_ai.ai_jobs là hai bảng đang tồn tại. Không thêm Cloudflare Queues/pgmq cho cùng mục đích khi chưa có bằng chứng cần mở rộng.
3. Worker: khi máy bật, nhận theo lô nhỏ, kiểm tra hash/metadata trước khi tải file, tái dùng phiên bản đã đạt; cache nguồn theo quota đĩa. Tác vụ chạy GPU tuần tự hoặc với concurrency phù hợp VRAM. Không yêu cầu máy cơ quan cài phần mềm. Khi máy tắt, queue chờ; không hứa xử lý video 24/7. Lease renewal, parallel worker test, checkpoint và cleanup staging chưa thực hiện.
4. QC: kiểm tra cứng kích thước, đủ sản phẩm, crop, lỗi render/âm thanh trước; sau đó so sánh ảnh gốc về hình dáng, họa tiết, màu sắc và độ trung thực. Lỗi cứng hoặc thiếu bằng chứng -> dừng, duyệt tay; không tự sửa bằng ảnh khác SKU. Lưu rubric/version, kết quả, bằng chứng và chi phí. Các bảng quality_reviews/media_assets chưa tạo.
5. Publish: chỉ phiên bản được duyệt vào R2; Cloudflare API kiểm tra SKU/public_id và expected version, cập nhật D1, trả receipt idempotent để Supabase ghi nhận. Không sửa giá/tồn kho từ AI. API publication, bảng publish_requests và đối soát chưa thực hiện.
6. Kênh bán: nhận asset đã duyệt, tái dùng một master để tạo phiên bản theo kênh, lịch đăng và biên nhận đăng. Chỉ tự động trên nền tảng đã có quyền API. Đơn từ kênh đi qua API D1 idempotent; chưa tự động hóa, không đồng bộ tồn hai chiều tùy tiện.
7. Analytics: dùng aggregate/read model phái sinh, lưu sự kiện có khóa chống trùng và thời hạn giữ; chỉ truy vấn dữ liệu được phép, không đưa PII vào pipeline AI. Không nằm trên đường checkout.

## 3. Luồng phát triển
GitHub PR -> CI unit + disposable PostgreSQL/D1 + security -> apply migration đã kiểm soát -> deploy Worker chỉ khi cần -> smoke readback/rollback-only fixtures -> nghiệm thu -> checkpoint.
Giữ nguyên demo-v1-stable. Không tự động áp migration hosted khi lịch sử migration khác version; phải reconcile trước. Không dùng GitHub Actions làm dịch vụ xử lý AI liên tục. Không dùng fake activity để giữ Supabase Free luôn thức. Không bật paid plan khi chưa có chấp thuận.

## 4. Tối ưu tài nguyên
- Lưu một bản gốc chuẩn, một master thành phẩm và derivative cần thiết; không copy full video giữa cả Drive, Supabase, R2.
- Hash + revision + SKU + recipe/version quyết định reuse; kiểm tra rẻ trước khi gọi model đắt. Video dùng keyframe/segment trước khi chạy QC toàn bộ khi cần; giữ kiểm tra đủ các đoạn có nguy cơ sai.
- Giới hạn concurrency, backoff, timeout; worker chỉ nhận việc khi có tài nguyên, không busy-loop. Bounded queue và lịch ingest thích ứng theo nhu cầu thực.
- Supabase chỉ metadata; đặt retention cho log, lưu báo cáo tổng hợp; chưa xóa dữ liệu cũ khi chưa có chính sách được duyệt.
- Không thêm Hyperdrive, Cron thứ hai, Auth mới, Vector DB hoặc cloud GPU nếu chưa có bottleneck đo được. Free tier không đảm bảo SLA.
- Số liệu cần đo: jobs/day, latency queue, tỷ lệ reuse, GPU/CPU phút/job, dung lượng/tăng trưởng, egress, tỷ lệ QC fail/retry, chi phí/asset đạt, click/order theo SKU.
- Mục tiêu MVP: giảm xử lý lặp, không block checkout, không phát sinh chi phí khi chưa được chấp thuận. Chưa có benchmark thực tế để công bố mức tiết kiệm.

## 5. Đã xác thực / chưa thực hiện
- GitHub baseline + Cloudflare website/D1/R2: hoạt động theo mốc demo đã nghiệm thu.
- Supabase project nguyet-thu-ai, Tokyo, PostgreSQL 17: ACTIVE_HEALTHY; health schema_version=1; hai bảng RLS bật, 0 sources/0 jobs tại thời điểm kiểm tra; 3 lượt hosted SQL rollback và 3 lượt CI SQL đạt. Không có cảnh báo security từ warning trở lên ở lần kiểm tra trước.
- Cloudflare-to-Supabase runtime: chưa có credentials/HTTP smoke test, adapter chỉ ở repo.
- Drive intake, scheduler, worker, QC, staging, R2 publication, channel automation: chưa chạy thực tế.
- Không chuyển D1 sang Supabase. Không xóa tài nguyên. Không thay đổi kho nghiệp vụ đang dùng.
- Bước tiếp theo: reconcile migration history, cấu hình secret bằng cơ chế bảo mật chính thức, test Cloudflare -> Supabase độc lập (thành công/từ chối/outage), rồi intake Drive và 1 SKU mẫu end-to-end. Chỉ sau đó phát triển video và đa kênh.
