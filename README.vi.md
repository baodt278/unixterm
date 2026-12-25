# UnixTerm

Tiếng Việt · [English](README.md)

Ứng dụng SSH và SFTP kiểu MobaXterm cho Ubuntu và Debian: lưu phiên, terminal nhiều tab, và khung duyệt file tự chạy theo thư mục của shell. Viết bằng Rust và Tauri 2, gói cài khoảng 8 MB. Giao diện có tiếng Anh (mặc định) và tiếng Việt.

![UnixTerm, kiểu Classic](docs/classic.png)

![UnixTerm, kiểu Claude với MultiExec](docs/claude.png)

## Cài đặt

Tải gói `.deb` hợp với máy ở trang [Releases](https://github.com/baodt278/unixterm/releases/latest) (`amd64` cho Intel/AMD, `arm64` cho ARM), rồi chạy:

```bash
sudo apt install ./UnixTerm_*_amd64.deb
```

Cần Ubuntu 22.04 hoặc Debian 12 trở lên. Mở **UnixTerm** từ menu ứng dụng hoặc chạy `unixterm`. Đổi sang tiếng Việt ở **Settings → Language**. Gỡ bằng `sudo apt remove unix-term`.

## Tính năng

- **Phiên**: chia thư mục, tìm nhanh, kết nối nhanh (`user@host:22`), nhập từ `~/.ssh/config` và MobaXterm (`.mxtsessions`), xuất ra file và khôi phục.
- **Terminal**: nhiều tab, bôi đen để sao chép, chuột phải để dán, tìm kiếm, phóng chữ, nhấn `R` để kết nối lại.
- **SFTP ở thanh bên**: tự mở cùng phiên SSH và chạy theo lệnh `cd`. Thả file vào cửa sổ để tải lên. Nhấp đúp để sửa, lưu là tự tải lên server.
- **SFTP hai khung**: máy này bên trái, server bên phải.
- **MultiExec**: gõ một nơi, nhiều phiên cùng nhận.
- **Máy trung gian**: vào server qua một hoặc nhiều gateway (`ProxyJump`).
- **Tunnel**: chuyển tiếp cổng local (`-L`), remote (`-R`) và SOCKS5 (`-D`), tự bật lại khi kết nối lại.
- **Lệnh mẫu**: lưu các lệnh hay dùng, nhấp đúp để chạy.
- **Số liệu server**: CPU, RAM, ổ đĩa, mạng, tải và thời gian chạy ở dưới terminal (server Linux).
- **Đăng nhập**: mật khẩu, file khoá (OpenSSH, PEM, PuTTY `.ppk`), ssh-agent, mã một lần.
- **Năm kiểu giao diện**: Classic, Modern, Flat, Claude, Glass; mỗi kiểu có nền sáng/tối và chỉnh được độ trong suốt.
- **Cập nhật**: mỗi ngày hỏi GitHub một lần, chỉ cài khi bạn bấm, và đối chiếu mã SHA-256 của GitHub. Tắt được trong Cài đặt.

## Dữ liệu lưu ở đâu

| Thứ | Nơi lưu |
| --- | --- |
| Phiên và cài đặt | `~/.config/unixterm/config.json`, không bao giờ chứa mật khẩu |
| Mật khẩu, passphrase | GNOME Keyring, chỉ khi bạn chọn "Nhớ" |
| Khoá server đã tin tưởng | `~/.ssh/known_hosts`, dùng chung với lệnh `ssh` |

Nếu khoá của server khác với `known_hosts`, UnixTerm từ chối kết nối và chỉ cách xoá khoá cũ.

UnixTerm không cài gì lên server. Việc theo lệnh `cd` và lấy số liệu chỉ đọc `/proc` qua một kênh SSH riêng.

## Giới hạn

- Chỉ chạy trên Linux. Gói `arm64` được build và kiểm thử tự động, chưa thử trên máy ARM thật.
- Mã một lần, ssh-agent và khoá `.ppk` đã làm nhưng chưa thử nhiều ngoài thực tế. Gặp lỗi thì mở issue giúp mình.

Phím tắt: bấm **Trợ giúp** trong ứng dụng, hoặc xem [README tiếng Anh](README.md#shortcuts).

## Phát triển

Cần Node 22.18 trở lên, Rust, và các thư viện dưới đây:

```bash
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev
npm install
npm run tauri dev      # chạy thử, sửa mã là thấy ngay
npm run tauri build    # đóng gói .deb
```

```bash
./check.sh             # mọi kiểm tra, GitHub chạy đúng lệnh này
./check.sh --ssh       # các test cần một SSH server thật, chạy trong Docker
./check.sh --audit     # tìm lỗ hổng thư viện
```

Trước khi sửa mã, đọc:

- [Yêu cầu](docs/REQUIREMENTS.md)
- [Kiến trúc](docs/ARCHITECTURE.md)
- [Chuẩn code](docs/CODE_STYLE.md)
- [Ngôn ngữ thiết kế](docs/DESIGN.md)
- [Kiểm thử](docs/TESTING.md)
- [Phát hành](docs/RELEASING.md)
- [Bài học](docs/LESSONS.md)
- [Nhật ký thay đổi](CHANGELOG.md)

## Giấy phép

[MIT](LICENSE)
