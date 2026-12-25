# UnixTerm

Ứng dụng SSH và SFTP cho Ubuntu và Debian: Tauri 2, Rust và TypeScript không khung. Hướng dẫn cho AI làm việc trong kho này; chỉ ghi điều máy không tự kiểm được, giữ dưới 60 dòng.

## Lệnh

- Mọi kiểm tra: `./check.sh`. GitHub chạy đúng lệnh này
- Test với một SSH server thật, cần Docker: `./check.sh --ssh`. GitHub cũng chạy. Đụng tới `ssh.rs`, `sftp.rs`, `tunnel.rs`, `monitor.rs` thì phải chạy
- Tìm lỗ hổng thư viện: `./check.sh --audit`
- Chạy thử: `npm run tauri dev`. Đóng gói: `npm run tauri build`
- Đổi số phiên bản: `python3 tools/set_version.py 0.5.0`

## Đọc trước khi làm

- `docs/REQUIREMENTS.md`: ứng dụng phải làm được gì
- `docs/ARCHITECTURE.md`: mã nào nằm ở đâu
- `docs/CODE_STYLE.md`: đặt tên, ghi chú, chữ hai ngôn ngữ
- `docs/DESIGN.md`: nguyên tắc giao diện và các mảnh có sẵn
- `docs/LESSONS.md`: lỗi đã gặp, đừng lặp lại

## Cách làm

1. Yêu cầu mới: thêm dòng `R…` trước, rồi mới viết mã. Chỗ nào người dùng chưa nói mà có nhiều cách hiểu thì hỏi.
2. Mỗi thay đổi một nhánh tách từ `main`. Phép tính đặt ở `src/core.ts` hoặc hàm Rust thuần, có test.
3. Chữ cho người dùng luôn viết cả hai: `tr("English", "Tiếng Việt")`. Chữ dựng một lần rồi nằm mãi thì dùng `live`.
4. Phần tử dựng bằng `h()`. Không ghép HTML từ chuỗi: tên file và lời nhắn từ server là của người lạ.
5. Mật khẩu và passphrase chỉ đi giữa hộp thoại, Rust và Keyring. Không ghi vào cấu hình, file xuất, nhật ký hay lời báo lỗi.
6. Sửa lỗi: tìm ra nguyên nhân, viết test đỏ làm lỗi hiện lại, rồi mới sửa.
7. Kiểm tra báo lỗi thì sửa mã, không tắt kiểm tra, không nới `csp` cho qua.
8. Đổi giao diện thì xem tận mắt ở một kiểu sáng và một kiểu tối, cả hai thứ tiếng.
9. Báo xong thì nói kết quả thật, kể cả phần chưa thử (thường là máy ARM). Cập nhật `CHANGELOG.md`, `docs/TESTING.md` cùng lúc với mã.

## Phải hỏi trước

Phát hành, đẩy lên nơi công khai, xóa thứ mình không tạo ra, đổi cách xác minh khóa server hay cách đăng nhập, thêm quyền trong `src-tauri/capabilities/`, thêm nơi ứng dụng gửi dữ liệu tới, bỏ một yêu cầu.

## Nói chuyện với người dùng

Ngắn, từ thường ngày, kết quả trước. Tên file và thuật ngữ chỉ nói khi cần.
