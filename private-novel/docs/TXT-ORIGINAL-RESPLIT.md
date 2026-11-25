# Xuất chương từ TXT gốc

Kéo nút tải tệp TXT trong **File gốc** vào **Cập nhật chương từ file TXT** của cùng truyện. Nhập regex hoặc để trống để tự nhận diện, xem số chương, rồi bấm **Tải các chương (.zip)**. ZIP chứa một tệp TXT UTF-8 cho mỗi chương, có số thứ tự và tên đã làm sạch. Bản xem trước giới hạn bảng ở 300 mục, ZIP chứa toàn bộ kết quả trong giới hạn 65.535 mục của ZIP.

Bản xem trước và xuất ZIP dùng cùng bộ chia, quy tắc đọc và xử lý TXT. Web Worker tạo ZIP bằng fflate có sẵn trong dự án. Nút tải chờ bản xem trước hiện tại hợp lệ. Có thể hủy trong lúc xuất. Kết quả được tạo trên trình duyệt và không ghi vào thư viện hoặc Kho chung.

Đã gỡ bản thử nghiệm áp dụng vào truyện, phần kiểm tra nhóm chương theo tệp và các thay đổi dành riêng cho giao thức đồng bộ chia lại chương. Luồng thêm chương hiện có vẫn dùng khung cập nhật sau khi đóng bản xem trước.

[DataTransfer trên MDN](https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API/Drag_data_store) · [fflate trên GitHub](https://github.com/101arrowz/fflate)

Pages e98a3fde, rollback f13139a7. Build và smoke Edge cục bộ/production đạt với tệp mẫu 302 chương. Đã kiểm tra regex lỗi, cấu trúc ZIP, thứ tự, UTF-8 và truyện giữ nguyên. Chưa kiểm riêng hủy và thiết bị di động.
