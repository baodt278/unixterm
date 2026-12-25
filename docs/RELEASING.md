# Phát hành

Chỉ phát hành khi chủ dự án nói.

1. `python3 tools/set_version.py X.Y.Z`. Ghi bản đó lên đầu [CHANGELOG.md](../CHANGELOG.md), bỏ chữ "(chưa phát hành)" nếu có.
2. `./check.sh`, `./check.sh --ssh` và `./check.sh --audit` chạy qua hết.
3. Đi hết bảng "Thử tận tay" trong [TESTING.md](TESTING.md).
4. Gộp nhiều thay đổi nhỏ vào một bản. Bản thứ hai trong cùng một ngày chỉ để sửa lỗi nặng, vì mỗi bản là một lần làm phiền người dùng.
5. Gộp vào `main`, đẩy lên, chờ GitHub báo xanh.
6. Đẩy tag `vX.Y.Z`. GitHub kiểm lại, đóng gói cho cả amd64 và arm64 rồi mới tạo bản phát hành, nên không có lúc nào bản phát hành thiếu gói. Mã SHA-256 của từng gói nằm ở trang tóm tắt của lần chạy đó.
7. Tải gói công khai về, cài thử, rồi mở bản trước và bấm Cập nhật.

Không đổi tên gói: `UnixTerm_X.Y.Z_amd64.deb` và `UnixTerm_X.Y.Z_arm64.deb`. Bản đang nằm trên máy người dùng tìm bản mới theo đuôi `_amd64.deb` và `_arm64.deb`.

Bản phát hành đã có thì GitHub không ghi đè. Gói hỏng thì ra bản mới, đừng thay file của bản cũ: người khác có thể đã tải.
