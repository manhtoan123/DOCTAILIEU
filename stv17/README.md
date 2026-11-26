# STV RealtimeChineseTranslate

Tiện ích Manifest V3 dịch trang tiếng Trung sang tiếng Việt, quản lý tên riêng,
dịch vùng chọn và hoàn tác nội dung đã dịch.

## Chạy bản đã sửa

1. Mở `chrome://extensions` hoặc `edge://extensions`.
2. Bật Developer mode, chọn Load unpacked và chọn thư mục `stv17` này.
3. Nếu đã cài bản này, bấm Reload tiện ích rồi tải lại các trang đang mở.
4. Bật “Tự động dịch” trong popup, hoặc dùng Alt+A để dịch thủ công.
   Alt+Z chuyển giữa dịch và hoàn tác.

## Các sửa đổi

- Các lần sửa/thêm tên dùng chung hàng đợi ở service worker để tránh mất mục
  khi lưu đồng thời. Lưu toàn bộ danh sách sẽ phát hiện bản đang sửa đã cũ.
- Thay vùng chọn chỉ thực hiện nếu nội dung vẫn khớp với lúc chọn; khi đã gõ
  thêm, tiện ích yêu cầu chọn lại.
- Chỉ sửa URL tài nguyên trong trang proxy của máy chủ đã cấu hình, không
  kích hoạt chỉ vì website thông thường có tham số `url=`.
- Theo dõi lại node/thuộc tính đã được website cập nhật, hỗ trợ hoàn tác trong
  open Shadow DOM. Hoàn tác giữ cập nhật mới của website và phục hồi các style
  chống tràn do tiện ích ghi, gồm cả mức ưu tiên `!important`.
- Chờ kết quả ghi trước khi báo lưu thành công; sửa tên giữ tab nguồn và báo
  riêng trường hợp đã lưu nhưng chưa yêu cầu dịch lại được trên trang.
- Giữ nguyên bố cục vùng ảnh, video, canvas, iframe, ảnh nền và lớp phủ khi
  chống tràn chữ; bảo vệ cả phần tử con trong lớp phủ và vùng ẩn trên mọi site.
- Tự động tắt chống tràn trên X/Twitter; đổi font chỉ ở phần chữ đã dịch và
  gỡ quy tắc font khi hoàn tác. Sau khi cập nhật, Reload tiện ích rồi tải lại
  trang để bỏ các kiểu bố cục mà bản cũ đã ghi vào trang.
- Quản lý danh sách tên qua “Mở Quản Lý Name” trong popup.
- Ngoại lệ chỉ tắt dịch tự động; nút Dịch, phím tắt và menu chuột phải vẫn hoạt động.
- Kết quả dịch đang chờ trước khi sửa tên không được ghi trở lại bộ nhớ đệm.

- Gửi yêu cầu dịch STV qua service worker bằng HTTPS trên mọi trang;
  giới hạn mỗi yêu cầu ở 15 giây và giữ cơ chế thử lại.
- Tuần tự hóa các lượt dịch, quét lại khi có yêu cầu phát sinh trong lúc đang dịch.
  Bỏ kết quả cũ sau khi hoàn tác hoặc tắt dịch tự động.
- Không ghi đè văn bản hay thuộc tính đã thay đổi trong lúc chờ máy chủ.
- Thuộc tính dịch thất bại được phép thử lại; không tự dịch giá trị textarea.
- Áp dụng trực tiếp thay đổi bật/tắt, thời gian chờ, máy chủ, font và theo dõi DOM.
- Dùng storage.local thống nhất cho tên riêng; giữ khả năng đọc dữ liệu sync cũ.
  Danh sách local rỗng được coi là thao tác xóa có chủ ý.
- Báo lỗi lưu trữ thay vì báo lưu thành công khi API trả lỗi.
- Đồng bộ giá trị mặc định trong popup với content script.
- Cho phép quét các phần tử con mới bên trong phần tử từng được dịch.

## Kiểm tra

Chạy `npm ci` rồi `npm test` để kiểm tra với DOM và API trình duyệt giả lập.
Chạy `node tests/browser-smoke.cjs` nếu đã cài Edge để kiểm tra giao diện trên
trình duyệt headless, với trang mẫu và API giả lập. Ảnh kiểm tra được lưu trong
`test-results`. Các kiểm thử không gọi máy chủ dịch thật.

Chạy `node tests/media-smoke.cjs` để kiểm tra bố cục ảnh/video, canvas, ảnh nền,
lớp phủ, vùng ẩn và font trước/sau dịch, dịch lại và hoàn tác trên Edge.
Kiểm tra này dùng trang mẫu giả lập, gồm hostname X/Twitter và một site chung;
không phải kiểm chứng trực tiếp nội dung X hoặc máy chủ dịch thật.

## Quản lý tên

Mở “Mở Quản Lý Name” trong popup để sửa danh sách tên, rồi lưu và dịch lại trang.

Kiểm tra thủ công trên trình duyệt sau khi tải tiện ích:

- Dịch trang có tiêu đề, tooltip, placeholder và nội dung được tải thêm.
- Bấm hoàn tác ngay khi đang chờ dịch; nội dung phải giữ nguyên bản gốc.
- Tắt mạng, thử dịch rồi bật mạng và thử lại; tooltip phải còn có thể dịch.
- Thêm tên trên trang, kiểm tra trong trình quản lý tên; xóa danh sách rồi tải lại.
- Thay đổi bật/tắt tự động, máy chủ và các tùy chọn theo dõi khi trang vẫn mở.
- Kiểm tra danh sách ngoại lệ, vùng chọn, iframe và các phím tắt.

## Giới hạn còn lại

Chưa xác minh end-to-end bằng tiện ích đã nạp trên Chrome/Edge hoặc chất lượng
đầu ra từ máy chủ thật. Nhánh Bing có sẵn trong mã nguồn chưa có cấu hình khóa
API; chưa xác minh hoạt động. Hook AJAX chèn script có thể bị CSP của trang
chặn; bộ theo dõi DOM là cơ chế độc lập. Cần tải lại trang sau khi cập nhật để
bỏ style mà các phiên bản cũ đã ghi trước khi có cơ chế lưu trạng thái hoàn tác.
