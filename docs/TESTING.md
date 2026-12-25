# Kiểm thử

## Tự động

`./check.sh` chạy mọi thứ trừ các test cần SSH server. `./check.sh --ssh` dựng một SSH server trong Docker ở cổng 2299 rồi chạy nốt chúng. GitHub chạy cả hai mỗi lần đẩy mã lên, trên amd64 và arm64.

| Test | Yêu cầu |
|---|---|
| `check_docs.py` | tài liệu khớp với nhau và với mã |
| `check_code.py` | R23: tên và ghi chú tiếng Anh, chữ đủ hai ngôn ngữ |
| `check_files.py` | C02: không có khóa, mật khẩu, gói nén hay file quá lớn |
| `check_app.py` | C03, C06: số phiên bản, `csp`, không ghép HTML, lệnh khớp hai bên |
| `core.test.ts` | R02, R17, R18, R24: đọc địa chỉ, lọc câu trả lời của terminal, lịch tìm bản mới |
| `i18n.test.ts` | R23 |
| Test trong `config.rs` | R03, R09: đọc `~/.ssh/config`, `ProxyJump` và file của MobaXterm |
| Test trong `choices.rs` | R22: chỉ nhận trình soạn thảo có cửa sổ |
| Test trong `monitor.rs` | R20: tính phần trăm và tốc độ giữa hai lần đo |
| Test trong `sftp.rs` | C06, R14: từ chối tên file nguy hiểm, tải về không ghi đè |
| Test trong `update.rs` | R24: chỉ nhận bản mới hơn, đúng kho, có mã kiểm |

Test cần SSH server thật, trong `tests.rs`:

| Test | Yêu cầu |
|---|---|
| `shell_follow_and_exit` | R06, R08, R10, R12: hỏi khóa server, sai mật khẩu một lần rồi vào được, gõ lệnh, đổi cỡ, theo `cd`, biết shell đã thoát |
| `wrong_password_gives_up` | R06 |
| `slow_terminal_applies_backpressure` | R10 |
| `sftp_round_trip` | R13, R14, R15: truyền cả thư mục, đổi tên, đổi quyền, xóa, sửa file từ xa |
| `cancelled_download_leaves_nothing` | R14 |
| `goes_through_jump_host` | R09 |
| `tunnels_in_three_directions` | R18 |
| `monitors_server` | R20 |

## Thử tận tay

Trước mỗi bản phát hành, đi hết bảng này trên bản cài từ gói `.deb`.

| Mã | Các bước | Kết quả đúng | Yêu cầu |
|---|---|---|---|
| T01 | Tạo thư mục và một phiên trong đó; sửa, nhân bản, xóa bản sao; đóng thư mục rồi mở lại ứng dụng | Phiên hiện đúng chỗ, có địa chỉ bên phải; thư mục vẫn đóng; tìm theo tên và theo cổng đều ra | R01, R04, R05 |
| T02 | Gõ `user@host:22` ở ô kết nối nhanh | Hỏi khóa server ở lần đầu, hỏi mật khẩu, vào được shell | R02, R06, R08 |
| T03 | Chọn "Nhớ", đóng rồi kết nối lại; sau đó bấm "Quên mật khẩu đã lưu" | Lần hai không hỏi, sau khi quên thì hỏi lại. `config.json` không có mật khẩu | R07, C04 |
| T04 | Sửa một khóa trong `known_hosts` thành khóa khác cùng loại, rồi kết nối | Bị từ chối, có lệnh `ssh-keygen -R` để xóa khóa cũ | R08 |
| T05 | Nhập từ `~/.ssh/config`; xuất phiên, xóa một phiên, khôi phục từ file vừa xuất | Phiên trở lại, không bị trùng; file xuất không có mật khẩu | R03, C04 |
| T06 | Trong terminal: bôi đen, dán bằng chuột phải, dán nhiều dòng, tìm, phóng chữ, lưu ra file, Ctrl và nhấp vào liên kết | Đúng như Trợ giúp ghi | R10, R25 |
| T07 | Gõ `exit`, rồi nhấn `R` | Báo phiên đã dừng, nhấn `R` thì vào lại, tunnel đang bật tự chạy lại | R11, R18 |
| T08 | `cd` sang thư mục khác; tạo, đổi tên, đổi quyền, xóa một file | Khung file chạy theo; xóa trên server thì hỏi và nói rõ là mất hẳn | R12, R13 |
| T09 | Thả vài file vào cửa sổ, có một tên đã có sẵn; tải về một thư mục rồi hủy giữa chừng | Hỏi trước khi ghi đè; hủy xong không còn file `.part` | R14 |
| T10 | Nhấp đúp một file trên server, sửa, lưu | Báo đã lưu lên server | R15, R22 |
| T11 | Mở SFTP hai khung, truyền qua lại; xóa một file ở khung bên trái | Truyền được hai chiều; file xóa nằm trong thùng rác | R13, R16 |
| T12 | Mở ba phiên, bật MultiExec, bỏ chọn một phiên, gõ `date`; chạy một lệnh mẫu | Hai phiên được chọn cùng nhận, phiên kia thì không | R17, R19 |
| T13 | Nhìn thanh số liệu dưới terminal vài giây, rồi tắt trong Cài đặt | Số đổi theo server; tắt thì biến mất | R20 |
| T14 | Mở Cài đặt, đổi ngôn ngữ, xem mọi trang | Chữ đổi hết, không lẫn, không bị cắt | R23 |
| T15 | Chọn từng kiểu ở sáng và tối, đổi độ đục, bấm Hủy rồi làm lại và bấm Lưu | Thấy ngay khi chọn; Hủy thì về như cũ; Lưu thì mở lại vẫn còn | R21 |
| T16 | Cài bản trước, thêm vài phiên và mật khẩu, bấm Cập nhật khi thanh báo hiện | Lên bản mới, phiên, thiết lập và mật khẩu còn nguyên | R24, C01 |
| T17 | Đóng cửa sổ khi còn phiên và một lượt truyền file | Hỏi trước, nói đúng số phiên và số lượt | R26 |
| T18 | Kéo cửa sổ, nhấp đúp thanh trên, thu nhỏ, `F11`, các phím tắt trong Trợ giúp | Như mọi ứng dụng khác | R25 |

## Chưa thử được

- Máy ARM có màn hình: gói `arm64` mới chỉ build và chạy test tự động.
- Mã một lần, ssh-agent, khóa có passphrase và khóa `.ppk`: chưa có test tự động, chưa thử nhiều trên server thật.
- Server không phải Linux: mã im lặng bỏ qua phần theo `cd` và số liệu, chưa thử.
- Việc cài bản mới qua `pkexec`: test tự động chỉ tới bước chọn gói, phần cài phải thử tay (T16).
- Lưu và đọc Keyring: test tự động cố ý không đụng tới Keyring của máy, phải thử tay (T03).
