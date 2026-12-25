# Kiến trúc

Cửa sổ là một trang web viết bằng TypeScript. Việc cần tới máy tính (SSH, file, Keyring, cài đặt) nằm ở phần Rust. Trang gọi sang Rust qua các lệnh trong `src/api.ts`; Rust báo lại bằng sự kiện (`prompt`, `closed`, `cwd`, `stats`, `transfer`, `edited`, `notice`).

## Phần Rust: `src-tauri/src/`

| File | Việc |
|---|---|
| `app.rs` | Mã và kho GitHub của ứng dụng |
| `main.rs` | Các lệnh trang gọi được, mở file bằng ứng dụng khác, clipboard |
| `ssh.rs` | Kết nối, xác minh khóa server, đăng nhập, shell, máy trung gian |
| `sftp.rs` | Duyệt, truyền và sửa file |
| `tunnel.rs` | Chuyển tiếp cổng |
| `monitor.rs` | Số liệu của server |
| `config.rs` | File cấu hình, Keyring, nhập từ `~/.ssh/config` và MobaXterm |
| `choices.rs` | Phông và trình soạn thảo có trên máy |
| `update.rs` | Tìm, tải, kiểm và cài bản mới |
| `lang.rs` | Ngôn ngữ của thông báo từ phần Rust |
| `tests.rs` | Test với một SSH server thật, server đó dựng từ `tests/sshd/Dockerfile` |

## Phần trang: `src/`

| File | Việc |
|---|---|
| `core.ts` | Phép tính thuần, có test |
| `api.ts` | Nơi duy nhất gọi sang Rust |
| `store.ts` | Phiên, lệnh mẫu, thiết lập và giá trị mặc định; báo cho giao diện vẽ lại, gộp các lần ghi đĩa |
| `i18n.ts` | Hai ngôn ngữ, đổi được ngay khi đang chạy |
| `dom.ts`, `ui.ts` | Dựng phần tử, hộp thoại, menu, thông báo |
| `appearance.ts`, `looks.css`, `style.css` | Năm kiểu giao diện, sáng và tối |
| `main.ts` | Khung cửa sổ, hàng tab, MultiExec, phím tắt, Cài đặt |
| `tabs.ts` | Tab SSH và tab SFTP: vòng đời kết nối, terminal |
| `filepane.ts` | Khung duyệt file, dùng chung cho cả hai loại tab |
| `sessions.ts`, `macros.ts`, `tunnels.ts`, `transfers.ts` | Cây phiên, lệnh mẫu, tunnel, danh sách truyền file |
| `prompts.ts` | Hỏi mật khẩu, mã một lần, khóa server |
| `updates.ts` | Thanh báo bản mới |
| `sample.ts` | Mẫu chữ để so phông |

## Dữ liệu nằm ở đâu

| Thứ | Nơi lưu |
|---|---|
| Phiên, lệnh mẫu, thiết lập | `~/.config/unixterm/config.json` |
| Mật khẩu, passphrase | Keyring, tên dịch vụ `unixterm`, mục `password:user@host:port` hoặc `passphrase:<file khóa>` |
| Khóa server đã tin | `~/.ssh/known_hosts`, dùng chung với lệnh `ssh` |
| Bản tạm của file đang sửa | Thư mục tạm, xóa khi thoát |

## Quy tắc

1. **Đã phát hành nên không đổi:** thư mục `unixterm`, tên dịch vụ và tên mục trong Keyring, tên khóa trong `store.ts`, identifier, đuôi tên gói `_amd64.deb` và `_arm64.deb`. Chúng đang nằm trên máy người dùng, và bản cũ tìm bản mới theo đuôi tên gói.
2. **Mỗi lần kết nối có một mã mới.** Sự kiện đến muộn của kết nối cũ không được đụng tới kết nối mới.
3. **Trang vẽ xong thì báo lại số byte** (`term_ack`). Rust ngừng đọc từ server khi còn quá 1 MB chưa vẽ, nếu không bộ nhớ phình mãi.
4. **Lệnh dùng GTK (`setting_choices`, `clipboard_write`) không được để `async`:** GTK chỉ chạy trên luồng chính.
5. **Lệnh Rust nào cũng coi dữ liệu nhận vào là của người lạ,** nhất là tên file từ server: đi qua `safe_name` trước khi ghép vào đường dẫn.
6. **Mở thêm nơi kết nối thì ghi vào [REQUIREMENTS.md](REQUIREMENTS.md)** (C03). `tools/check_app.py` so mã với tài liệu.

## Thêm một phần

- **Một thiết lập:** một dòng trong `defaults` ở `src/store.ts`, một dòng trong `openSettings` ở `src/main.ts`.
- **Một lệnh:** hàm trong Rust, tên trong `generate_handler!`, một dòng trong `src/api.ts`.
- **Một kiểu giao diện:** một dòng trong `looks` ở `src/appearance.ts`, một bộ biến trong `src/looks.css`.
