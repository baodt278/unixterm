# Ngôn ngữ thiết kế

Mọi màn hình ghép từ cùng một bộ mảnh. Cần phần mới thì dùng lại mảnh có sẵn, đừng vẽ kiểu riêng.

## Nguyên tắc

1. **Cho thấy, đừng chỉ gọi tên.** Một lựa chọn phải cho người dùng thấy nó làm gì: hình vẽ, ví dụ thật hoặc chạy thử tại chỗ.
2. **Kết quả ở trên, cách chỉnh ở dưới.** Giá trị hiện tại luôn đọc được mà không phải mở thêm gì.
3. **Một thao tác là xong.** Việc hay làm có nút, menu chuột phải và phím tắt.
4. **Màu nhấn chỉ dùng cho thứ đang chọn hoặc việc chính.** Mỗi hộp thoại có nhiều nhất một nút màu nhấn.
5. **Giải thích một câu, bằng từ thường ngày.** Nói điều người dùng nhận được, không nói cách máy làm.
6. **Bấm phải có phản hồi.** Việc lâu thì hiện đang làm tới đâu, xong thì báo, lỗi thì nói lý do.

## Chọn mảnh nào

| Cần | Dùng | Ở đâu |
|---|---|---|
| Hỏi một việc, điền vài ô rồi lưu | Hộp thoại; thêm `wide` khi nhiều ô | `modal` trong `src/ui.ts` |
| Hỏi có làm không | Hộp hỏi; việc không lấy lại được thì đặt `danger`: nút màu đỏ, trỏ sẵn vào Hủy | `confirmBox` trong `src/ui.ts` |
| Hỏi một cái tên | Hộp một ô; tên file thì chọn sẵn phần trước đuôi | `askText` trong `src/ui.ts` |
| Một dòng trong hộp thoại | Nhãn bên trái, ô bên phải | `field` trong `src/ui.ts` |
| Bật hoặc tắt | Ô đánh dấu kèm chữ | `check` trong `src/ui.ts` |
| Chọn một trong vài mục ngắn | Dãy nút liền nhau | `.segments` trong `src/looks.css` |
| Chọn một kiểu nhìn thấy được | Ô có hình thu nhỏ, dùng chính màu của kiểu đó | `.look`, `.swatch` trong `src/looks.css` |
| Việc làm được với một mục | Menu chuột phải, có ghi phím tắt | `menu` trong `src/ui.ts` |
| Báo kết quả hoặc lỗi | Thông báo góc dưới, tự tắt; lỗi hiện lâu hơn | `toast`, `attempt` trong `src/ui.ts` |
| Danh sách ở thanh bên | Cây | `.tree`, `.node` trong `src/style.css` |
| Danh sách file | Khung file, chỉ dựng các dòng đang thấy | `FilePane` trong `src/filepane.ts` |
| Trạng thái kết nối | Chấm tròn: xám, cam nhấp nháy, xanh | `.dot` trong `src/style.css` |
| Phần trăm đang dùng | Vạch ngắn, đỏ khi từ 90% | `.meter` trong `src/style.css` |
| Biểu tượng | Hình vẽ sẵn trong mã | `icon` trong `src/dom.ts` |

## Số đo

- Chữ chung 13, tên cửa sổ con và mục trong hộp thoại 13 đậm, ghi chú 12.
- Dòng trong danh sách file cao 24, hàng tab cao 30.
- Hộp thoại rộng 430, loại rộng 570.
- Bo góc không viết số: ô và nút dùng `--r`, hộp thoại và menu dùng `--R`, tab dùng `--tab-r`. Mỗi kiểu giao diện một cỡ.

## Màu

Mỗi kiểu giao diện có một bộ biến cho nền sáng và một bộ cho nền tối, ở đầu `src/looks.css`. Mã chỉ gọi theo vai trò, không viết mã màu riêng. Vài chỗ cố định ở mọi kiểu: chấm trạng thái, thanh MultiExec màu cam, thông báo góc dưới.

| Vai trò | Dùng cho | Biến |
|---|---|---|
| Nền | Khung cửa sổ, đầu bảng | `--bg` |
| Tấm | Thanh bên, ô nhập, hộp thoại | `--panel` |
| Thanh | Thanh công cụ, đầu hộp thoại | `--bar` |
| Terminal | Nền terminal, tối ở mọi kiểu | `--term` |
| Nhấn | Thứ đang chọn, việc chính | `--accent` |
| Chữ, chữ mờ | Nội dung, ghi chú | `--text`, `--muted` |
| Viền, rê chuột, đang chọn | | `--line`, `--hover`, `--select` |
| Nguy hiểm, ổn | Nút xóa, lỗi; xong việc | `--danger`, `--ok` |

`--bg`, `--panel`, `--bar`, `--term` đã trộn độ đục. Cần màu đặc thì dùng tên có đuôi `-c`. Hộp thoại và menu luôn đặc để dễ đọc.

## Lời viết

- Nút là một động từ: "Lưu", "Mở thử". Không dùng "OK".
- Hỏi thì trả lời được bằng nút ngay dưới.
- Báo lỗi nói chuyện gì xảy ra và làm gì tiếp: "Mất kết nối tới server. Nhấn R để kết nối lại".
- Không đổ lỗi cho người dùng, không dùng thuật ngữ.

## Trước khi xong

- [ ] Xem ở một kiểu sáng và một kiểu tối, bằng cả hai thứ tiếng.
- [ ] Tên dài không bị tràn; danh sách dài cuộn được mà nút vẫn thấy.
- [ ] Làm được hết bằng bàn phím: Tab tới được, Enter để chọn, Esc để đóng.
- [ ] Vẫn đọc được khi cửa sổ trong suốt.
- [ ] Trình đọc màn hình gọi đúng tên và giá trị của từng thứ bấm được.
