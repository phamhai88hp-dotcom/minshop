# Bộ kiểm thử chung

Tự nhận loại dự án, tự chấm 0–100 từng phần, báo cáo tiếng Việt. Dùng cho dự án bất kỳ, thường được
gọi qua skill `kiem-thu-du-an`.

```sh
npm ci
node chay.mjs --project /đường/dẫn/dự-án --url http://localhost:3000 --out /tmp/kiem-thu
```

Kết quả: `bao-cao.md` (người đọc), `ket-qua.json` (máy đọc, đưa vào `--compare` ở lần sau), `anh/` (ảnh chụp).

| Phần | Đo gì | Cần |
|---|---|---|
| Điện thoại, Máy tính | tràn ngang, nút nhỏ, chữ nhỏ, tương phản, viền khi bấm Tab, tiếng Anh lẫn trong web tiếng Việt | `--url` |
| Thẩm mỹ | số cỡ chữ, bo góc, chiều cao nút, số màu, ảnh méo | `--url` |
| Tốc độ | điện thoại tầm trung + 4G chậm: hiện nội dung, đơ, nhảy chỗ, KB tải, ảnh quá to, cuộn khựng | `--url` |
| Việc thật | làm từng bước như người dùng, đếm chạm/màn/giây | `viec` trong `kiem-thu.json` |
| Độ mượt của game | ms tính toán mỗi khung, khung khựng, rò bộ nhớ, lệnh vẽ, MB tải | game canvas/WebGL + `--url` |
| Bảo mật | khoá lộ trong mã và trong JS tải về, header, file nhạy cảm, trang phải đăng nhập, thư viện có lỗ hổng | mã và/hoặc `--url` |
| Bug | link hỏng, lỗi JS, ảnh không hiện, kiểm thử hỏng, lỗi kiểu | mã và/hoặc `--url` |
| Code thừa | file, hàm, thư viện, ảnh/âm thanh không dùng; đoạn chép lại | mã |
| Mã app/game | Unity: việc nặng trong Update, ảnh tắt nén; Android: chưa thu gọn bản phát hành | mã |

Phần không đo được nằm ở mục **Chưa đo được**, không bao giờ tính là đạt.

## `kiem-thu.json` (đặt ở gốc dự án, không bắt buộc)

```json
{
  "trang": ["/", "/san-pham"],
  "boQua": ["/tai-lieu"],
  "khongChup": ["/admin/khach-hang"],
  "canDangNhap": ["/admin", "/tai-khoan"],
  "dangNhap": { "trang": "/login" },
  "viec": [
    { "ten": "Tìm sản phẩm", "chamToiDa": 2, "manToiDa": 2, "giayToiDa": 8,
      "buoc": [{ "mo": "/" }, { "nhap": ["Tìm kiếm", "bình"] }, { "phim": "Enter" }, { "thay": "Kết quả" }] },
    { "ten": "Thêm ghi chú", "ghi": true,
      "buoc": [{ "mo": "/ghi-chu" }, { "bam": "Thêm" }, { "nhap": ["Nội dung", "[QA] thử"] }, { "bam": "Lưu" }, { "thay": "[QA] thử" }],
      "don": [{ "bam": "Xoá" }] }
  ],
  "game": { "trang": "/choi", "batDau": ["Chơi ngay"], "phim": ["ArrowLeft", "Space"] }
}
```

- Bước: `mo` (đường dẫn), `bam`, `nhap` [ô, chữ], `chon` [ô, giá trị], `phim`, `thay`, `khongThay`, `diaChi` (biểu thức).
  Chỗ bấm ghi bằng chữ người dùng thấy; cần bộ chọn CSS thì viết `css=#gui`.
- Việc có `"ghi": true` chỉ chạy khi có `--write`, và chỉ nên chạy trên bản thử. `don` luôn chạy để dọn.
- Tài khoản thử: biến môi trường `KIEMTHU_USER`, `KIEMTHU_PASSWORD`. Không ghi mật khẩu vào file.

Tự kiểm: `npm test` (dựng dự án mẫu có lỗi cài sẵn và dự án mẫu tốt, khoảng 1 phút).
