# Bài học

Lỗi nào mất công tìm thì ghi một dòng. Lặp lại lần hai thì viết thành kiểm tra tự động rồi ghi ở cột cuối.

| Chuyện gì xảy ra | Vì sao | Lần sau | Máy kiểm bằng |
|---|---|---|---|
| Báo "xong" rồi người dùng vẫn gặp lỗi | Chỉ thử trên bản sạch, người dùng đang có dữ liệu cũ | Luôn thử cả cài mới và cài đè lên bản trước | |
| Nhấp đúp vào phiên hay file không ăn | Cú nhấp đầu vẽ lại danh sách, phần tử bị thay giữa hai lần nhấn | Nhấp chuột chỉ tô lại dòng đang chọn, không dựng lại danh sách | |
| Nhấp đúp thanh trên để phóng to không ăn trên Linux | `data-tauri-drag-region` giao chuột cho trình quản lý cửa sổ ngay lần nhấn đầu | Tự bắt chuột, chỉ kéo cửa sổ khi chuột đã nhích đi | |
| Chữ đậm hẳn lên khi danh sách dài ra | WebKit vẽ vùng có thanh cuộn trên lớp riêng, khử răng cưa kiểu khác | Đặt một kiểu khử răng cưa cho cả ứng dụng | |
| Góc cửa sổ bo tròn mà vẫn thấy nền vuông | Nền của `body` lan ra cả cửa sổ | Cho `html` một ảnh nền vô hình | |
| Không đọc được clipboard | WebKitGTK chặn `navigator.clipboard.readText` | Đọc và ghi clipboard bằng GTK ở phần Rust | |
| Gõ nhanh bị đảo chữ | Hai lời gọi sang Rust chạy song song có thể tới sai thứ tự | Gửi lần lượt, cái trước xong mới gửi cái sau | |
| Bộ nhớ phình khi server xả nhiều chữ | Đọc từ server nhanh hơn tốc độ vẽ | Trang báo lại phần đã vẽ, Rust ngừng đọc khi còn quá nhiều | `slow_terminal_applies_backpressure` |
| MultiExec gõ ra chữ lạ ở phiên khác | Terminal tự trả lời server cũng đi chung đường với chữ người dùng gõ | Lọc các câu trả lời đó trước khi phát sang phiên khác | `core.test.ts` |
| Dòng cuối của terminal bị cắt | FitAddon chỉ trừ lề của `.xterm`, không trừ lề của khung ngoài | Đặt lề ở `.xterm` | |
| Cài bản cập nhật báo không đọc được gói | `apt` đọc file bằng tài khoản `_apt`, không vào được thư mục tạm của người dùng | Mở quyền đọc cho thư mục và file trước khi gọi `apt-get` | |
| Test hỏng trên GitHub mà trên máy thì chạy | Máy của GitHub không có màn hình nên GTK không khởi động được | Test cần màn hình thì tự bỏ qua khi `gtk::init` lỗi | |
