# Nhật ký thay đổi

Mỗi dòng nói người dùng được gì, kèm mã yêu cầu. Bản mới nhất nằm trên cùng.

## 0.4.6

- Gõ `sftp://user@host` ở ô kết nối nhanh thì mở SFTP, không còn mở nhầm SSH (R02).
- App vẫn tìm bản mới khi đồng hồ máy từng bị chỉnh lùi (R24).
- Bên trong: dọn mã, thêm test và tài liệu.

## 0.4.5

- Thư mục phiên đang đóng hay mở thì lần sau vẫn vậy (R05).

## 0.4.4

- Chữ không còn đậm lên khi danh sách dài ra và có thanh cuộn (R21).

## 0.4.3

- Phần chọn giao diện nằm chung trong Cài đặt, hộp thoại gọn hơn (R21).

## 0.4.2

- Địa chỉ server hiện ngay trong cây phiên, kèm cổng nếu khác 22 (R04).
- Ô tìm phiên tìm được theo cả cổng (R04).

## 0.4.1

- Chọn phông terminal và trình soạn thảo từ danh sách có trên máy, có dòng xem thử phông (R22).
- Độ đục chỉnh bằng ô số, mỗi lần bấm 5% (R21).
- Gói cài kéo theo `libgtk-3-bin` và `xdg-utils`, cần khi mở file (R15).

## 0.4.0

Bản đầu tiên trong kho mã này.

- Phiên theo thư mục, kết nối nhanh, nhập từ `~/.ssh/config` và MobaXterm, xuất và khôi phục (R01, R02, R03).
- Đăng nhập bằng mật khẩu, khóa, ssh-agent, mã một lần; mật khẩu lưu trong Keyring; kiểm khóa server (R06, R07, R08).
- Máy trung gian và tunnel `-L`, `-R`, `-D` (R09, R18).
- Terminal nhiều tab, MultiExec, lệnh mẫu, số liệu server (R10, R11, R17, R19, R20).
- Khung file chạy theo lệnh `cd`, SFTP hai khung, kéo thả, sửa file từ xa (R12, R13, R14, R15, R16).
- Năm kiểu giao diện, tiếng Anh và tiếng Việt (R21, R23).
- Tự báo bản mới, cài bằng một lần bấm (R24).
