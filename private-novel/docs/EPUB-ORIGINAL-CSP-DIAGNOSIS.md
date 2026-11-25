# Đánh giá lỗi CSP và đồng bộ file gốc EPUB

Ngày 19/11/2026. Phạm vi gồm chính sách tài liệu production, mã đồng bộ và một bản gốc EPUB 50.103.242 byte đang chờ trên Kho chung.

## Kết luận

Giữ thay đổi `worker-src 'self' blob:` cho trường hợp trình duyệt cần dựng Worker từ Blob. Cả `/` và `/phong-toi` trên production đã trả directive này khi kiểm tra. Lỗi Console về `worker-src 'self'` có thể tái hiện độc lập với lỗi đồng bộ. Trong Edge, chính sách cũ chặn Blob Worker thử nghiệm, nhưng cả hai chính sách đều cho phép đồng bộ và tải lại EPUB tổng hợp đúng kích thước file đang kẹt, với SHA-256 khớp. Vẫn cần trace của lần gửi file thật để tìm nguyên nhân. [CSP Level 3](https://www.w3.org/TR/CSP3/#directive-worker-src)

## Ranh giới thực thi

| Luồng | Cách chạy và chính sách liên quan |
| --- | --- |
| SHA-256 file gốc | `hashBlob` gọi `createSHA256` của hash-wasm. Thư viện compile/instantiate WebAssembly trong ngữ cảnh hiện tại. Đọc Blob theo từng lát 256 KiB. Quyền biên dịch WASM đến từ `script-src 'wasm-unsafe-eval'`. [Mã hash](../src/features/import-export/services/backup.ts#L32) |
| EPUB package | `epub-zip` đọc Blob bằng stream, giải nén bằng `DecompressionStream('deflate-raw')` và kiểm CRC. [Mã đọc ZIP](../src/features/import-export/services/epub-zip.ts#L28) |
| Import, xem trước TXT và Convert | Các Worker do Vite đóng gói được khởi tạo qua `new Worker(new URL(..., import.meta.url))`. PDF.js được cấu hình dùng URL asset cùng origin. PDF.js có wrapper Blob khi Worker URL khác origin, còn đường gọi hiện tại chỉ định asset cục bộ. [Import worker](../src/features/import-export/services/importer.ts#L45) · [PDF worker](../src/features/import-export/services/pdf-convert.ts#L3) |
| Khung hiển thị EPUB | Iframe `sandbox="allow-scripts"` dùng CSP riêng, bridge được cấp nonce, `connect-src 'none'`. Quyền Blob Worker của trang mẹ không yêu cầu mở thêm quyền trong khung EPUB. [CSP của iframe](../src/features/import-export/services/epub-render.ts#L114) |
| Gửi dữ liệu lên kho | `fetch` tới API cùng origin dùng `connect-src 'self'`. Handler là Pages Functions. [Header trang chính](../server/auth.ts#L18) · [Client upload](../src/features/sync-cloud/services/cloud-original-client.ts#L233) |

Chưa có Initiator hoặc stack của lỗi Blob Worker thực tế trên thiết bị. Đó là dữ liệu cần thu nếu lỗi này vẫn xuất hiện sau một lần tải mới trang với header hiện tại. Giữ các ràng buộc script và iframe hiện hành.

## File đang chờ trên production

D1 có một reservation còn hiệu lực ở trạng thái `pending` từ 11:37:38 giờ Việt Nam. Truy vấn R2 theo prefix chính xác của source trả 0 object tại thời điểm kiểm. Truy vấn sự kiện Observability theo source ID trong cửa sổ 11:35–15:25 giờ Việt Nam trả 0 sự kiện. Việc thiếu log chưa cho biết trình duyệt có gửi PUT hay không. Mốc `updated_at` là mốc của hàng metadata và có thể giữ nguyên qua các lần retry.

50.103.242 byte tương đương khoảng 47,8 MiB. Ngưỡng app là 64 MiB, tức 67.108.864 byte. File này đi qua một `PUT …/data`. Số part và số phiên multipart bằng 0 là đúng cho nhánh này. Khi file lớn hơn ngưỡng, client chọn R2 multipart nếu capability có mặt, hoặc dùng route parts tương thích. [Ngưỡng và kích thước phần](../src/features/import-export/services/original-parts.ts) · [Định tuyến upload](../server/cloud-originals.ts#L275)

Đối với bản ghi EPUB thường đang kiểm, client băm trước khi hiện dòng “Lưu file gốc” và trước POST reservation. Client chỉ chạy lần băm trong giao dịch Dexie sau khi server đã xác nhận `ready`, để khóa nguồn và kiểm lại bytes trước khi lưu xác nhận local. Lỗi ở bước ACK có thể làm UI chưa đếm xong trên thiết bị gửi. Trạng thái production hiện tại nằm sớm hơn, ở khoảng giữa reservation và xuất bản file gốc. [Kiểm SHA trước reservation](../src/features/sync-cloud/services/cloud-original-client.ts#L161) · [Giao dịch ACK](../src/features/sync-cloud/services/cloud-original-client.ts#L111)

## Cách xác định nguyên nhân ở lần tái hiện

Dùng tab Network trên thiết bị đang giữ EPUB, bật Preserve log, rồi dùng thao tác thử lại hiện có. Ghi trạng thái HTTP và mã `error` JSON của POST tạo reservation và PUT `/data`, thời lượng, thời điểm và Ray ID nếu có. Chỉ cần các trường này cùng Initiator nếu CSP xuất hiện. Không cần sao chép token, header Authorization, cookie, nội dung EPUB hoặc HAR đầy đủ. Có thể mở live tail Pages cùng lúc để nối request với outcome phía server. [Log Pages Functions](https://developers.cloudflare.com/pages/functions/debugging-and-logging/)

| Dấu hiệu | Bước cần khoanh vùng |
| --- | --- |
| Không có PUT | Xem POST đã trả descriptor hợp lệ chưa, sau đó kiểm tra lỗi JavaScript và kiểm tra nguồn local ngay trước PUT. |
| PUT bị hủy hoặc sát 120 giây | Đối chiếu deadline browser và backend với tình trạng tab, tốc độ tải lên và log Pages. |
| PUT trả `422 original_upload_failed` | Handler gom lỗi body, timeout, checksum và R2 put vào cùng mã. Cần outcome phía Pages/R2 để tách nguyên nhân. |
| PUT trả `503 original_unavailable` hoặc `original_publish_failed` | Kiểm object R2, checksum, thông tin HEAD và bước chuyển D1 sang `ready`. |
| PUT trả `200/201` với `state:ready` | Kiểm ACK Dexie trên máy gửi và GET file từ ngữ cảnh khác. |

## Kiểm chứng đã chạy

- Auth và client upload đạt 57/57 ca. Workerd/D1/R2 cục bộ đạt 15/15 ca, gồm luồng chia phần 65 MiB bằng TXT, lỗi checksum, phục hồi khi xuất bản D1 lỗi và bảo vệ tombstone.
- Build đạt với TEMP/TMP nằm dưới `.dsh-tmp`, output build riêng. Bundle chính có cùng tên asset với HTML production.
- Thử A/B dùng Edge, mã `syncBookOriginals` và `downloadOriginal` hiện tại, IndexedDB thật, D1/R2 cục bộ. Cả hai chính sách trả GET 200, POST 201, PUT 201, D1 `ready`. Profile thứ hai tải được đủ 50.103.242 byte và SHA-256 khớp. Chỉ thử nghiệm Worker Blob đổi kết quả theo CSP. Thử này kiểm đường chuyển tệp, chưa kiểm render nội dung file thật hay kết nối của thiết bị đang lỗi.
- Log và script fixture cục bộ nằm trong `.dsh-tmp/epub-csp-diagnosis/`. Đây là khảo sát đọc production và thử trên môi trường cô lập. Bản EPUB thật vẫn chờ lần đối chiếu request.
