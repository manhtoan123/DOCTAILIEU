# Làm mới danh mục và phục hồi đồng bộ Kho chung

## Hành vi

- Phòng tối hiện truyện local khi danh mục đang tải. Danh mục và danh sách xóa được đọc song song. Các lần focus dùng chung lượt đang chạy. Khi có thay đổi đã xác nhận từ server trong lúc tải, ứng dụng chạy thêm một lượt để lấy kết quả mới.
- Chỉ lưu danh mục khi tất cả trang được xác nhận là công khai, phân trang hợp lệ và danh sách xóa đã được áp dụng. Cache IndexedDB tối đa 8 MiB cho mỗi origin, chỉ dùng để hiển thị. Trạng thái lỗi làm mới vẫn hiện trên tủ sách. Đổi kết nối xóa trạng thái cloud của phiên cũ. Xóa truyện gửi điều kiện của bản đã xem để server xác nhận trước khi dọn local.
- Báo đầy đủ lỗi theo truyện và theo bước bản đọc hoặc tệp gốc. Bản đọc đã nhận ACK hợp lệ vẫn được đưa vào danh mục khi bước tệp gốc thất bại. Các lỗi dữ liệu hoặc xung đột giữ bản local, với kiểm tra lại thủ công sau khi xử lý. Xung đột bản đọc hiện SHA rút gọn và kích thước hai bản khi bản cloud có mặt trong danh mục.
- Thử lại tối đa hai lần cho lỗi truyền tạm thời, dùng cùng bytes và SHA cho snapshot. Tôn trọng `Retry-After`. Nếu server yêu cầu chờ hơn 30 giây, hoãn lượt thử đó và áp dụng thời gian chờ cho mục còn lỗi trong phiên. Tệp gốc tải theo xác nhận từng tệp và tái sử dụng phần đã xác nhận.
- Nút kiểm tra lại hiện cả khi danh sách chỉ còn xung đột. Lượt thủ công báo khi bắt đầu, khi đang chờ lượt hiện tại và khi kết thúc, kể cả lúc không có bản nào được gửi thành công. Kết quả cho biết số lỗi còn lại và số truyện phải chờ theo `Retry-After`. Tự đồng bộ không thay thế yêu cầu thủ công đang chờ. Lỗi dữ liệu nguồn và xung đột tiếp tục hiện bên dưới.
- Người dùng có thể yêu cầu kiểm tra lại trong lúc đồng bộ nền đang chạy. Nút xác nhận xếp hàng ngay tại danh sách lỗi, khóa lượt trùng trong khi yêu cầu đang chờ hoặc chạy và mở lại sau khi xử lý. Lượt thủ công tiếp tục dùng hàng đợi đồng bộ hiện có. [Workbox Queue và cơ chế replay](https://github.com/GoogleChrome/workbox/blob/v7/packages/workbox-background-sync/src/Queue.ts)
- Với tệp gốc có tên hoặc đường dẫn cũ bị validator từ chối, dùng tên tải xuống đã làm sạch cho thông tin gửi Kho chung. Tệp gửi dùng độ dài Blob thực và chỉ được gửi nếu SHA-256 khớp với SHA đã lưu. Giữ tên, đường dẫn, kích thước khai báo và byte trên thiết bị. Khi kích thước thực vượt trần định dạng, thông báo hiện kích thước thực và trần. Tham khảo cách loại ký tự điều khiển trong [sanitize-filename](https://github.com/parshap/node-sanitize-filename).
- Hàng xung đột bản đọc có nút **Tải bản đọc trên thiết bị**. Tệp `.snapshot` chứa đúng bản đọc định gửi. Tên tệp kèm ID và SHA của bản Kho chung đã thấy cùng SHA bản tải xuống để đối chiếu trước khi thay. Nút chỉ tải xuống trên thiết bị. Thay bản trên Kho chung cùng ID còn cần bản đọc được xuất và xác minh phiên bản hiện hành, các chỉnh sửa chương gắn với SHA cũ và quyền ghi quản trị. Kho hiện ở chế độ ghi công khai nên không mở quyền ghi đè chung qua API.

### Thay đúng bản xung đột đã được duyệt

- D1 0021 chỉ cho quản trị viên tạo bản duyệt gồm ID truyện, SHA hiện tại, SHA mới, số byte mới và hạn sử dụng. Lượt đồng bộ thông thường chỉ thay khi các điều kiện khớp đủ và không có bản chỉnh sửa chương dùng chung đã ghi cho truyện. Server kiểm SHA trước khi dùng quyền này. Nếu thiếu bản duyệt hoặc bản Kho chung đã đổi, vẫn trả 409.
- D1 đặt chỗ cho bản mới trong ngân sách hiện có. R2 ghi bản mới thành đối tượng bất biến, kiểm số byte và checksum rồi mới chuyển con trỏ D1 bằng điều kiện SHA cũ. ID và đường dẫn đọc không đổi. Đối tượng cũ được giữ và được dọn nếu sau này xóa truyện khỏi kho. Thiết bị khác đã lưu truyện cục bộ vẫn cần đối chiếu bản của nó với Kho chung. [D1 Worker API](https://developers.cloudflare.com/d1/worker-api/d1-database/) · [R2 ghi có điều kiện](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)
- Với lỗi xung đột chưa có thông tin từ danh mục, nút xuất vẫn hiện. Tên tệp ghi rõ chưa có SHA Kho chung. Chỉ duyệt sau khi đối chiếu được bản cloud đang hoạt động theo ID. Khi bản xuất nằm trên D:, chỉ đọc để đối chiếu, còn dữ liệu gửi do app lấy lại từ thư viện trên thiết bị.
- D1 0020 nâng giới hạn **đồng bộ tệp gốc TXT** lên 64 MiB, bằng ngưỡng gửi một yêu cầu hiện có. Giữ giới hạn nhập TXT, giới hạn PDF/DOCX, kiểm SHA và tổng ngân sách Kho chung.

## Nguồn tham khảo

- Workbox dùng dữ liệu đã lưu trong lúc làm mới. App áp dụng ở danh mục đã xác minh theo quyền truy cập và danh sách xóa, dùng kho IndexedDB hiện có. [Workbox StaleWhileRevalidate](https://github.com/GoogleChrome/workbox/blob/v7/packages/workbox-strategies/src/StaleWhileRevalidate.ts)
- PouchDB chờ tăng dần sau lỗi đồng bộ. App dùng số lần thử hữu hạn và giữ nguyên xác nhận byte/SHA. [PouchDB backoff](https://github.com/apache/pouchdb/blob/master/packages/node_modules/pouchdb-replication/src/backoff.js) · [HTTP Retry-After](https://www.rfc-editor.org/rfc/rfc9110.html#section-10.2.3)
- PouchDB phát trạng thái lỗi và tạm dừng riêng. Ứng dụng báo tiến trình nút kiểm tra lại riêng với kết quả gửi thành công và danh sách lỗi. [PouchDB backoff](https://github.com/apache/pouchdb/blob/master/packages/node_modules/pouchdb-replication/src/backoff.js)

## Kiểm tra

- 17/11/2026: Pages `57629e21`, D1 0020 và 0021. Build đạt, unit trọng tâm 161/161, persistence 40/40, HTTP workerd/D1/R2 14/14. Đã gửi và đọc lại TXT tổng hợp 46.624.427 byte với SHA đúng, thử thay bản bằng một quyền đúng SHA và giữ đường dẫn. Edge production 2/2 trên fixture cô lập sau khi tập trung ca tải một tệp thiếu SHA cloud. Lượt thử tải hai tệp liên tiếp từng timeout ở lượt thứ hai trên Android mô phỏng. Full suite có 45 lỗi trước khi cập nhật ca kỳ vọng TXT cũ, ca đó đã đạt khi chạy riêng. D1 giữ một quyền chờ cho snapshot thực đã đối chiếu SHA trên D:. Dữ liệu thay thế sẽ đến từ trình duyệt của người dùng, không gửi tệp trên D:.

- 17/11/2026: Pages `3793aa65`, bản trước `8d9e087f`. Kiểm tra trọng tâm 146/146, build đạt, hai bộ native chạy riêng 31/31, E2E build 4/4 và smoke production với API giả lập 2/2. Full suite 2.801 đạt, 53 lỗi, 7 bỏ qua. Các ca ghi tệp gốc lỗi khi chạy cả suite đã đạt khi chạy riêng. Smoke xác minh xuất bản đọc khi xung đột và không gửi bản xuất lên server. Chưa có dữ liệu ba bản đọc trên thiết bị để thay thế bản Kho chung thật.

- 17/11/2026: Pages `8d9e087f`, bản trước `fa22719b`. Build đạt. Edge và Android mô phỏng 2/2 trên build và 2/2 trên production với Kho chung giả lập. Ca kiểm tra giữ một lượt nền đang chạy lúc bấm, xác nhận nút nhận yêu cầu và chỉ thực hiện một lượt thủ công sau khi lượt nền kết thúc.

- 17/11/2026: Unit phục hồi 4/4, build đạt, Edge và Android mô phỏng 4/4 trên bản dựng. Pages `fa22719b`, bản trước `8f7d2320`. Smoke production 2/2 với API Kho chung giả lập. Lượt thử lại thực hiện đủ sáu yêu cầu và vẫn hiện kết quả khi cả sáu còn xung đột. Dữ liệu thật trong ảnh chưa được chạy thử.

- Bản dựng phát hành kiểm 162 ca client/schema và 20 ca HTTP native trên D1/R2 cô lập. Edge và Pixel 7 mô phỏng đạt 4 ca với danh mục 14 trang, cache khi reload, lỗi trang giữa, focus liên tiếp, mục đã xóa, cùng sáu xung đột và một bản đọc gửi thành công.
- Đối chiếu toàn suite với cùng nền phát hành cho thấy ba ca mới thất bại do thông báo SHA-256 thiếu từ `checksum`. Đã sửa câu chữ và chạy lại hai spec sync-scale cùng spec phục hồi, 15/15 đạt. Các thất bại khác của lượt full đều có trong baseline.
- Pages `b14155e3` trên nền production `d6800f17`. HTML, JS và CSS của domain chính khớp SHA-256 của bản dựng. API danh mục và danh sách xóa đều trả HTTP 200. E2E production đạt 4/4 với API cô lập, smoke mở truyện mẫu khi offline đạt 1/1. Rollback `d6800f17`. Log `.dsh-tmp/cloud-sync-release-*.log` trong checkout phát hành.
- Giới hạn dữ liệu thật: Kho chung đã có bản đọc *Luân hồi nhạc viên*. Chưa xác định trường metadata tệp gốc trên hồ sơ Edge của người dùng, chưa chỉnh dữ liệu cũ và chưa đối chiếu hai phiên bản truyện thật. Chưa kiểm thử trên Android vật lý.

- Pages 7b010519, D1 0022/0023. TXT 65 MiB đã qua ca HTTP D1/R2 gửi từng phần và kiểm SHA khi ghép. Hai snapshot có mục đang chờ được đối chiếu SHA chỉ đọc và duyệt đúng ID/hash. Ca native xác nhận bản đang chờ đổi sang sẵn sàng qua cùng đường dẫn. Chờ thiết bị gửi lại hai bản đã duyệt. Full suite TXT trước sửa nhỏ trạng thái chờ 2.809 đạt, 47 lỗi, 7 bỏ qua.


## Tiến độ gửi bản đọc

Dòng Đang gửi truyện có thanh % theo byte gửi của bản đọc. XHR upload chỉ dùng cho PUT snapshot khi App yêu cầu tiến độ, giữ kiểm receipt SHA, xử lý HTTP, retry 120 giây và điều kiện ghi ACK. 100% chờ kho xác nhận; ẩn khi kết thúc hoặc lỗi. Tệp gốc giữ trạng thái cũ. Tham khảo WHATWG XMLHttpRequest ProgressEvent. Build đạt, unit 6/6, E2E preview cuối 6/6, HTTP cục bộ bắt sự kiện upload thật 2/2, production 2/2 với sự kiện tiến độ mô phỏng và API bị chặn. Bản d91ec512 được phát hành đồng thời và khớp index-DLMD3_Oy.js đã kiểm, không deploy lại. Log .dsh-tmp/cloud-upload-progress-*.log.


## Tiến độ tải bản đọc về thiết bị

downloadCloudBook báo % theo byte từ stream tới App khi mở truyện chỉ có trên Kho chung hoặc dùng CloudPanel. 100% hiển thị kiểm tra/lưu, ẩn khi kết thúc hoặc lỗi. Giữ SHA và kiểm kích thước, không đổi danh mục/tệp gốc. Build mã 0, unit 6/6, preview HTTP cục bộ 2/2 thấy mốc 50% với dữ liệu chia đôi, production 2/2 mở snapshot tổng hợp với API bị chặn, Edge và Android mô phỏng. Pages 62248dc0, rollback 5cccfe60, canonical index-DtOhgyBv.js. Log .dsh-tmp/cloud-download-*.log.


## Thanh tiến độ chung thay cho phần trăm từng truyện

Một thanh tiến độ chung. Chiều lên tính số truyện đã xử lý trên tổng hàng đợi, gồm tệp gốc và lần thử lại, hiển thị lỗi riêng; chiều xuống dùng thanh chờ cho lượt cập nhật danh mục vì API phân trang chưa có tổng. Bỏ % theo từng truyện và XHR của lượt trước. Không thêm truy vấn COUNT hay tải hàng loạt. Build/diff đạt; unit 6/6 có mốc 0–7, E2E 4/4 ở preview và production với API tổng hợp, Edge desktop và Android mô phỏng. Pages d0b3e405, rollback 66b697da, canonical index-Cn5NcnrB.js. Log .dsh-tmp/cloud-batch-*.log.


## Tối ưu cache danh mục D1 & bật `enable_request_signal` (27/11/2026)

- **Hành vi:**
  - `listCloudBooks()` ([cloud-client.ts](../src/features/sync-cloud/services/cloud-client.ts)) gửi `X-Catalog-Format: 1` để giữ trường `format` trong cache IndexedDB (tránh ghi đè danh sách thiếu `format` làm `refreshCloudCatalog()` phải gửi `X-Catalog-Format: refresh` và tải lại toàn bộ các trang), đồng thời chỉ ghi cache khi mọi mục đều có trường `format` (không làm hỏng cache trước phản hồi từ server cũ).
  - `catalogFormatSql` ([cloud-library.ts](../server/cloud-library.ts)) gộp hai nhánh `EXISTS` trên `cloud_originals` thành một lượt quét duy nhất (`MAX(CASE ...)` giữ ưu tiên `epub` > `txt` > `null`) và tự fallback an toàn nếu schema cũ chưa có bảng `cloud_epub_original_refs`.
  - Bật `"compatibility_flags": ["enable_request_signal"]` trong [wrangler.jsonc](../wrangler.jsonc) và [wrangler.ai.jsonc](../wrangler.ai.jsonc) (giữ `compatibility_date: "2026-01-01"`) để các trình lắng nghe `request.signal` ở AI dịch, CapCut TTS và upload tệp gốc thực sự nhận sự kiện ngắt khi người dùng hủy/đóng trang.
- **Nguồn tham khảo:** [Cloudflare Workers `enable_request_signal`](https://developers.cloudflare.com/changelog/post/2026-11-02-request-signal-default/) · [D1 Insights & Pricing](https://developers.cloudflare.com/d1/platform/pricing/).
- **Kiểm tra:** Unit kho chung/danh mục `10/10` file (`120/120`, gồm 3 ca hồi quy mới trong `tests/catalog-revision-sync.test.ts`), native workerd/D1/R2 `4/4` file (`40/40`), `npm.cmd run build` (`VITE_TTS_GATEWAY=capcut-v2`, `index-CQlemrF5.js`), `wrangler deploy --config wrangler.ai.jsonc --dry-run` và `wrangler pages functions build` đều mã thoát `0`; E2E `e2e/cloud-catalog.spec.ts` + `e2e/public-library.spec.ts` trên `vite preview` đạt `8/8` (`chromium` + `android-layout`). Log tại `.dsh-tmp/cf-opt/`.
- **Trạng thái deploy & giới hạn:** **Chưa deploy** lên Cloudflare Pages / AI Worker vì `wrangler whoami` trong phiên hiện tại chưa đăng nhập (`Not authenticated`). Do đó chưa đo trực tiếp số dòng đọc D1 sau tối ưu, chưa kiểm tra 3 bản truyện đang chờ từ 12/11 trên D1 production và chưa kiểm thực tế cắt `request.signal` trên production.
