# Yêu cầu

Mỗi yêu cầu có một mã cố định, dùng lại trong [kiểm thử](TESTING.md) và [nhật ký thay đổi](../CHANGELOG.md). Yêu cầu mới lấy số tiếp theo. Yêu cầu bỏ đi thì ghi "đã bỏ" ở đầu câu, không dùng lại số.

Một yêu cầu tốt nói người dùng làm được gì và thấy gì, không nói mã viết thế nào.

Kho mã bắt đầu từ bản 0.4.0, nên mọi thứ có từ trước đó đều ghi 0.4.0.

## Chức năng

| Mã | Yêu cầu | Từ bản |
|---|---|---|
| R01 | Lưu phiên SSH hoặc SFTP, chia vào thư mục; sửa, nhân bản, xóa được. Trang chủ hiện chín phiên dùng gần nhất | 0.4.0 |
| R02 | Kết nối nhanh bằng cách gõ địa chỉ: `user@host:22`, `ssh -p 2222 user@host`, `[::1]:22` hoặc tên một phiên đã lưu | 0.4.0 |
| R03 | Nhập phiên từ `~/.ssh/config` và từ MobaXterm; xuất mọi phiên và lệnh mẫu ra một file rồi khôi phục lại, không kèm mật khẩu | 0.4.0 |
| R04 | Cây phiên hiện địa chỉ server cạnh tên; tìm được theo tên, tài khoản, địa chỉ và cổng | 0.4.2 |
| R05 | Thư mục phiên đang đóng hay mở thì lần sau vẫn vậy | 0.4.5 |
| R06 | Đăng nhập bằng mật khẩu, file khóa (OpenSSH, PEM, PuTTY `.ppk`), ssh-agent, mã một lần. Sai mật khẩu thì hỏi lại, quá bốn lần thì dừng | 0.4.0 |
| R07 | Mật khẩu và passphrase chỉ được lưu khi người dùng chọn "Nhớ", và lưu trong Keyring. Mật khẩu đã lưu của một phiên quên đi được | 0.4.0 |
| R08 | Lần đầu tới một server thì hiện vân tay khóa và hỏi. Khóa khác với `known_hosts` thì từ chối kết nối và chỉ cách xóa khóa cũ | 0.4.0 |
| R09 | Vào server qua một hoặc nhiều máy trung gian | 0.4.0 |
| R10 | Terminal nhiều tab: bôi đen là sao chép, chuột phải là dán, tìm chữ, phóng chữ, lưu nội dung ra file, giữ Ctrl để mở liên kết. Dán nhiều dòng mà shell sẽ chạy ngay thì hỏi trước | 0.4.0 |
| R11 | Phiên bị ngắt thì nói rõ, nhấn `R` để kết nối lại | 0.4.0 |
| R12 | Khung file ở thanh bên mở cùng phiên SSH và chạy theo lệnh `cd`; tắt được | 0.4.0 |
| R13 | Duyệt file trên server: tạo, đổi tên, xóa, đổi quyền, sắp xếp, hiện file ẩn, gõ chữ để nhảy tới. Xóa trên máy này thì vào thùng rác, xóa trên server thì hỏi và nói rõ là mất hẳn | 0.4.0 |
| R14 | Tải lên và tải về cả thư mục, thấy tiến độ và tốc độ, hủy được mà không để lại file dở. Trùng tên trên server thì hỏi, tải về thì đặt tên khác | 0.4.0 |
| R15 | Nhấp đúp để sửa file trên server; lưu là tự tải lên. Không tải lên được thì bản sửa được giữ trong thư mục Tải về | 0.4.0 |
| R16 | Tab SFTP hai khung: máy này bên trái, server bên phải | 0.4.0 |
| R17 | MultiExec: gõ một nơi, các phiên đã đánh dấu cùng nhận | 0.4.0 |
| R18 | Tunnel local (`-L`), remote (`-R`), SOCKS5 (`-D`); cái nào đang bật thì tự bật lại khi phiên kết nối lại | 0.4.0 |
| R19 | Lưu lệnh mẫu, nhấp đúp để chạy trong phiên đang mở | 0.4.0 |
| R20 | Dưới terminal hiện CPU, RAM, ổ đĩa, mạng, tải và thời gian chạy của server Linux; tắt được | 0.4.0 |
| R21 | Chọn được năm kiểu giao diện, sáng hoặc tối, độ đục, và thấy kết quả ngay khi chọn; bấm Hủy thì về như cũ | 0.4.0 |
| R22 | Chọn phông terminal và trình soạn thảo từ danh sách có trên máy, thấy trước phông | 0.4.1 |
| R23 | Dùng được bằng tiếng Anh và tiếng Việt, đổi ngay không cần mở lại. Lần đầu là tiếng Anh | 0.4.0 |
| R24 | Biết khi có bản mới và cài bằng một lần bấm. Không tự cài. Tắt được việc tự hỏi | 0.4.0 |
| R25 | Phím tắt cho việc hay làm, và một bảng Trợ giúp liệt kê chúng | 0.4.0 |
| R26 | Đóng một phiên đang kết nối, hoặc thoát khi còn phiên hay lượt truyền file, thì hỏi trước | 0.4.0 |

## Ràng buộc

| Mã | Ràng buộc |
|---|---|
| C01 | Cập nhật không được làm mất dữ liệu hay thiết lập của người dùng. File cấu hình hỏng thì giữ lại thành `config.json.broken`, không ghi đè |
| C02 | Khóa, mật khẩu và mã truy cập không bao giờ nằm trong kho mã |
| C03 | Ứng dụng chỉ tự kết nối tới: `api.github.com` để hỏi bản mới (mỗi ngày một lần, hoặc khi bấm "Kiểm tra ngay"); `github.com` và máy chủ file mà nó chuyển tới để tải gói khi bấm Cập nhật. Còn lại chỉ tới nơi người dùng tự nhập: server SSH, máy trung gian, và đích của tunnel |
| C04 | Mật khẩu và passphrase không bao giờ nằm trong `config.json`, trong file xuất, hay trong lời báo lỗi |
| C05 | Không cài gì, không ghi gì lên server ngoài việc người dùng bảo làm. Theo lệnh `cd` và lấy số liệu chỉ đọc `/proc` và `df` qua một kênh riêng |
| C06 | Thứ server gửi về là của người lạ: tên file như `../x` bị từ chối, chữ không bao giờ được hiểu là HTML |

## Giới hạn đã biết

- Chỉ chạy trên Linux.
- Gói `arm64` được build và kiểm thử tự động, chưa thử trên máy ARM có màn hình.
- Mã một lần, ssh-agent và khóa `.ppk` đã làm nhưng chưa thử nhiều ngoài thực tế.
- Theo lệnh `cd` và số liệu server chỉ có khi server là Linux và cho chạy lệnh riêng.
