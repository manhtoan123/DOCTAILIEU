# Nghiên cứu STV RealtimeChineseTranslate

Ngày khảo sát 25/11/2026. Phạm vi gồm checkout `stv17` phiên bản `1.7.0`, mã runtime, kiểm thử có sẵn và một luồng chạy unpacked trên Edge. Thư mục có Git nhưng nhánh `master` chưa có commit và chưa có remote cấu hình, nên kết quả mô tả cây mã tại máy này.

## Chức năng và điểm vào

| Chức năng | Nơi triển khai |
| --- | --- |
| Dịch toàn trang bằng nút **Dịch**, Alt+A hoặc menu chuột phải. Alt+Z chuyển giữa dịch và hoàn tác. | [inject.js:652](src/inject/inject.js#L652), [inject.js:1536](src/inject/inject.js#L1536), [contextMenu.js:101](src/inject/contextMenu.js#L101) |
| Dịch vùng chọn qua tooltip, có thể thay vùng chọn trong ô nhập khi text gốc vẫn khớp. | [inject.js:572](src/inject/inject.js#L572), [inject.js:631](src/inject/inject.js#L631) |
| Đối chiếu nguyên văn qua hover, inline, cả hai hoặc tắt. Panel có trình sửa Name theo vùng chọn. Chế độ mặc định là hover. | [bilingual.js:5](src/inject/bilingual.js#L5), [bilingual.js:89](src/inject/bilingual.js#L89), [browser_action.html:110](src/browser_action/browser_action.html#L110) |
| Quản Lý Name nhập file và lưu cả danh sách. Ô Thêm nhanh nhận nhiều dòng và yêu cầu dịch lại tab đang hoạt động. | [popup_name.js:57](src/browser_action/popup_name.js#L57), [popup_name.js:89](src/browser_action/popup_name.js#L89), [popup.js:122](src/browser_action/popup.js#L122) |
| Ngoại lệ theo hostname, gồm cả tên miền con. Từng frame so khớp hostname của chính nó và bỏ qua dịch tự động khi khớp. Lệnh dịch thủ công vẫn hoạt động. | [popup_exclude.js:17](src/browser_action/popup_exclude.js#L17), [inject.js:128](src/inject/inject.js#L128), [inject.js:1159](src/inject/inject.js#L1159) |
| Dịch nội dung động, gồm open Shadow DOM, lớp chữ chạy/phụ đề nhận diện qua DOM và video text tracks. Chống tràn có tùy chọn theo domain. | [inject.js:187](src/inject/inject.js#L187), [inject.js:1318](src/inject/inject.js#L1318), [inject.js:1374](src/inject/inject.js#L1374), [inject.js:1403](src/inject/inject.js#L1403) |

## Luồng dữ liệu

1. Manifest V3 nạp `bilingual.js` trước `inject.js` trên mọi frame phù hợp, kể cả phạm vi `file://` khi trình duyệt cấp quyền truy cập file. Content script đọc cấu hình từ `storage.sync`. Tự động dịch mặc định tắt. File local được nhận diện là trang tiếng Trung có nhánh tự dịch riêng khi mở, kể cả khi cài đặt chung đang tắt. [manifest.json:17](manifest.json#L17) · [inject.js:94](src/inject/inject.js#L94) · [inject.js:254](src/inject/inject.js#L254)
2. `realtimeTranslate` thu thập text, tiêu đề và một số thuộc tính như `alt`, `placeholder`, `aria-label`. Nhánh text chia theo ngưỡng 4.500 ký tự và 60 mục, tối đa ba batch đồng thời trong một lượt của một frame. Thuộc tính đi tuần tự. Nhánh overlay chạy riêng và dùng `Promise.all`, nên mức ba batch chỉ áp dụng cho nhánh text thông thường. Dịch có khử trùng lặp trong batch, cắt text đơn dài và giữ cache tối đa 5.000 mục trong bộ nhớ của content script. [inject.js:21](src/inject/inject.js#L21) · [inject.js:207](src/inject/inject.js#L207) · [inject.js:946](src/inject/inject.js#L946) · [inject.js:1022](src/inject/inject.js#L1022) · [inject.js:1200](src/inject/inject.js#L1200) · [inject.js:1318](src/inject/inject.js#L1318)
3. Content script áp dụng quy tắc Name rồi gửi text qua `stvTranslate`. Service worker POST dữ liệu form tới máy chủ HTTPS đã chọn, mặc định `sangtacviet.com`, với timeout 15 giây mỗi lần gửi. Dịch thông thường thử tối đa ba lần. Phản hồi cần có đúng số đoạn phân tách như yêu cầu. Khi cập nhật Name hoặc máy chủ, bản dịch từ cache cũ bị loại. [inject.js:94](src/inject/inject.js#L94) · [inject.js:300](src/inject/inject.js#L300) · [inject.js:1005](src/inject/inject.js#L1005) · [inject.js:1087](src/inject/inject.js#L1087) · [translateRelay.js:6](src/inject/translateRelay.js#L6)
4. Content script giữ nguyên văn, bản đã áp dụng và các style do extension ghi để hoàn tác. Trước khi ghi bản dịch, nó đối chiếu nội dung hiện tại với đầu vào. Khi hoàn tác, nó chỉ phục hồi giá trị còn khớp với bản extension từng ghi. [inject.js:1130](src/inject/inject.js#L1130) · [inject.js:1234](src/inject/inject.js#L1234) · [inject.js:1489](src/inject/inject.js#L1489)
5. Các thao tác ghi Name đi qua `stvMutateNames` và chung một hàng đợi trong service worker. `storage.local` là nguồn chính. Dữ liệu sync cũ chỉ được đọc khi thiếu giá trị local. Lưu toàn bộ kiểm tra snapshot để tránh ghi đè thay đổi mới từ nơi khác. Nút **Lưu** trong Quản Lý Name cập nhật danh sách. Thêm nhanh và sửa từ panel song ngữ có bước yêu cầu dịch lại. [nameStore.js:10](src/inject/nameStore.js#L10) · [nameStore.js:39](src/inject/nameStore.js#L39) · [popup_name.js:89](src/browser_action/popup_name.js#L89) · [popup.js:140](src/browser_action/popup.js#L140) · [bilingual.js:60](src/inject/bilingual.js#L60)

## Phát hiện cần lưu ý

| Phát hiện | Bằng chứng và tác động |
| --- | --- |
| Thêm nhanh Name có thể báo đã dịch lại dù bản dịch thất bại | Đã tái hiện trên Edge unpacked. Endpoint trả HTTP 503 cho cả ba lần thử và DOM vẫn là nguyên văn, nhưng frame trả `{ok: true}` cho `applyNamedataAndTranslate`. Lượt dịch kết thúc bình thường ở cấp Promise khi từng batch trả rỗng. Popup dùng xác nhận từ ít nhất một frame để hiển thị “và dịch lại trang”. [inject.js:1214](src/inject/inject.js#L1214) · [inject.js:1557](src/inject/inject.js#L1557) · [contextMenu.js:30](src/inject/contextMenu.js#L30) · [popup.js:140](src/browser_action/popup.js#L140) |
| Danh sách ngoại lệ áp dụng theo frame | Ngoại lệ cho trang chính không bao phủ iframe có hostname khác. Máy chủ dịch nhận phần text hoặc thuộc tính đã quét khi dịch, bao gồm dữ liệu trên trang riêng tư hoặc tài liệu local nếu các điều kiện chạy được đáp ứng. Hành vi thực tế trên iframe chéo nguồn còn cần kiểm chứng. [manifest.json:23](manifest.json#L23) · [inject.js:169](src/inject/inject.js#L169) · [inject.js:193](src/inject/inject.js#L193) · [inject.js:1087](src/inject/inject.js#L1087) |
| Hai cơ chế tùy chọn cần kiểm tra trên trang thật | Hook XHR chèn script vào tài liệu và phụ thuộc CSP. Nhánh sửa URL tài nguyên yêu cầu origin máy chủ đã cấu hình và đường dẫn `/` hoặc `/tsm.php`. Hai trường hợp proxy hợp lệ và website thông thường có `url=` đã có test mô phỏng. [inject.js:9](src/inject/inject.js#L9) · [inject.js:1276](src/inject/inject.js#L1276) · [inject.js:1624](src/inject/inject.js#L1624) · [features.test.cjs:100](tests/features.test.cjs#L100) |
| Một số mô tả trong README thuộc phiên bản trước | Checkout hiện có song ngữ và ô Thêm nhanh Name. Luồng dịch thực thi qua STV relay. Tìm trong `src/` và manifest không thấy nhánh Bing hoặc tham chiếu runtime tới `translate_cache.json`. Cửa sổ `editname_window.html` còn trong cây mã, còn các điểm vào Name hiện diện trong UI là nút Quản Lý Name, ô Thêm nhanh và panel song ngữ. [README.md:74](README.md#L74) · [browser_action.html:110](src/browser_action/browser_action.html#L110) · [browser_action.html:130](src/browser_action/browser_action.html#L130) · [background.js:5](src/inject/background.js#L5) |

Nếu sửa một chỗ trước, ưu tiên phản hồi sau khi áp dụng Name. Trạng thái lưu từ điển và trạng thái dịch lại cần lấy từ kết quả tương ứng để người dùng biết khi nào cần thử lại.

## Kiểm chứng ngày 25/11/2026

| Kiểm tra | Kết quả |
| --- | --- |
| `npm test` | **33/33**. JSDOM và API giả lập. |
| `node tests/browser-smoke.cjs` | **Qua**. Edge headless với trang mẫu và API giả lập. Kiểm tra hover, sửa Name trong panel, bố cục di động và hoàn tác. |
| `node tests/media-smoke.cjs` | **Qua**. Edge headless với trang mẫu. Kiểm tra ảnh, video, canvas, lớp phủ, vùng ẩn, font và phục hồi style. |
| Edge nạp extension unpacked, profile tạm | **Qua** luồng nạp service worker, mở trang popup và lưu Name qua `chrome.storage.local`. Trang HTTPS cục bộ thuộc ngoại lệ giữ nguyên văn và không phát sinh request tự động trong lúc kiểm tra. Bấm **Dịch** phát sinh một POST thật tới endpoint mô phỏng, Name được áp dụng vào kết quả, và Alt+Z khôi phục nguyên văn. Đã tái hiện riêng tình huống báo dịch lại thành công khi endpoint trả 503. |

Các kiểm chứng dùng trang mẫu và dữ liệu tổng hợp. Máy chủ SangTacViet thật, website thực tế, iframe chéo nguồn, file local và vòng đời worker qua lần khởi động lại vẫn chưa được thử trong lượt này. Chỉ cập nhật báo cáo này.
