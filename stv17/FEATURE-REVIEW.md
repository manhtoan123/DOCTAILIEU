# Rà soát tính năng STV17 — 23/10/2026

## Trạng thái sau sửa

Đã sửa cả 7 nhóm phát hiện dưới đây. Kiểm thử hồi quy hiện tại nằm trong
`tests/features.test.cjs`: hàng đợi tên, phát hiện xung đột danh sách, bảo vệ
vùng chọn, giới hạn proxy, cập nhật DOM, open Shadow DOM, hoàn tác style và
phản hồi lưu/áp dụng. Trình sửa tên và ngoại lệ cũng giữ tab nguồn khi mở cửa sổ.

Kết quả: 25/25 kiểm thử Node qua; hai bài Edge smoke song ngữ và media qua.
Bài media đã bổ sung kiểm tra phục hồi style của khối chữ khi hoàn tác.
Chưa xác minh extension hoàn chỉnh với máy chủ dịch thật hoặc mọi website.

Phần từ đây trở xuống là bằng chứng và mô tả trước khi sửa; các số dòng là
của bản đã rà soát, có thể thay đổi ở mã hiện tại. Script trong `test-results`
là bài tái hiện lịch sử, không dùng để kiểm tra bản đã sửa; dùng `npm test`
và hai lệnh smoke trong README để kiểm tra hiện tại.

## Kết quả rà soát trước khi sửa

Kết luận: các luồng cơ bản có kiểm thử đều chạy qua, nhưng chưa thể kết luận toàn bộ tính năng hoạt động đúng. Có lỗi mất cập nhật danh sách tên, thay sai vùng nhập và sửa URL ngoài phạm vi trang proxy.

Đây là lượt đánh giá; mã ứng dụng không được sửa trong lượt này.

## Bằng chứng kiểm tra

- `npm test`: 13/13 kiểm thử qua.
- `node tests/browser-smoke.cjs`: qua trên Edge headless; hover, sửa tên, chọn chữ, lưu, dịch lại, bố cục hẹp và hoàn tác.
- `node tests/media-smoke.cjs`: qua trên Edge headless; bố cục media/lớp phủ, font, dịch lặp và hoàn tác trên trang mẫu.
- `node test-results/feature-audit.cjs`: xác nhận 7 tình huống lỗi hiện tại. Script này kiểm tra hành vi lỗi hiện có; exit code 0 có nghĩa đã tái hiện được các lỗi, không phải tính năng đã đúng.
- Các bài kiểm tra dùng API trình duyệt/máy chủ dịch giả lập. Hai bài smoke chạy layout trên trình duyệt thật nhưng không nạp extension hoàn chỉnh.
- Chưa xác minh máy chủ STV thật, Bing, clipboard thật, menu chuột phải trong extension đã nạp, iframe chéo nguồn hoặc website thật của người dùng.

## Phát hiện và thứ tự sửa

### 1. P1 — Lưu tên đồng thời có thể làm mất cập nhật

Vị trí: `src/inject/inject.js:401`, đặc biệt thao tác đọc ở dòng 406 và ghi ở dòng 428; các trình quản lý tên cũng đọc rồi ghi toàn chuỗi độc lập.

Hai tab lưu hai tên vào cùng danh sách. Cả hai cùng đọc dữ liệu cũ trước khi ghi; lần ghi cuối thay thế toàn bộ kết quả của lần trước. Bài tái hiện gọi đồng thời `upsertNamedataEntry('张三', 'Tên A')` và `upsertNamedataEntry('李四', 'Tên B')`: dữ liệu cuối chỉ còn `$李四=Tên B`.

Đề xuất: gom các thao tác sửa tên về một đầu mối trong service worker và xếp hàng các lần đọc/sửa/ghi. Mọi đường ghi, gồm sửa song ngữ, thêm tên và lưu hàng loạt, phải dùng chung đầu mối. Với trình soạn toàn bộ danh sách, cần phát hiện danh sách đã đổi kể từ lúc mở trước khi ghi đè.

### 2. P1 — Thay bản dịch vào ô nhập dùng vị trí vùng chọn đã cũ

Vị trí: `src/inject/inject.js:509`.

Chọn `旧文字` trong textarea `旧文字 abc`, lấy ngữ cảnh dịch, rồi gõ thêm `NEW ` vào đầu ô trong khi chờ. Khi thay bản dịch, mã vẫn dùng vị trí 0–3 cũ, xóa `NEW` thay vì chữ đã chọn. Kết quả tái hiện: `Bản dịch 旧文字 abc`.

Đề xuất: trước khi thay, xác nhận giá trị ô nhập và phần chữ tương ứng vẫn khớp với lúc chọn; nếu đã thay đổi thì yêu cầu chọn lại. Áp dụng kiểm tra tương tự cho Range trong contenteditable.

### 3. P1 — Nhánh proxy tự đổi ảnh/link trên website thông thường

Vị trí: `src/inject/inject.js:1304`, `1393`, `1403`.

`startScript()` kích hoạt `attachAll()` khi bất kỳ trang nào có tham số `url=` hoặc `stv_url=`; không xác nhận đây là trang proxy STV. Bật tự dịch trên `https://example.test/view?url=https%3A%2F%2Funrelated.test%2Fbook%2Fchapter.html` làm ảnh `/picture.png` đổi sang `https://unrelated.test/picture.png` và link `/next` bị chuyển qua máy chủ STV.

Ảnh/link sai nguồn đã được tái hiện. Cùng nhánh mã còn sửa form, stylesheet và iframe; tác động lên chúng được xác định từ mã, chưa kiểm tra riêng từng loại trong bài tái hiện.

Đề xuất: chỉ cho phép viết lại URL trong ngữ cảnh proxy được xác nhận rõ ràng, giới hạn origin/đường dẫn hoặc tín hiệu riêng do hệ thống proxy tạo. Tham số `url` thông thường không đủ làm điều kiện.

### 4. P2 — Trang cập nhật nội dung cũ sẽ bị bỏ dịch; hoàn tác ghi lại dữ liệu lỗi thời

Vị trí: `src/inject/inject.js:813`, `871`, `1128`, `1175`.

Sau khi dịch một text node, cờ `__stvOriginalText` làm node đó bị bỏ qua dù website đã đổi chính node ấy sang chữ Trung mới. Thuộc tính alt/title cũng bị bỏ qua do danh sách loại đã dịch không được kiểm tra lại theo giá trị hiện tại.

Hai tình huống đều đã tái hiện: đổi chữ hoặc alt từ `旧文字` sang `新文字` sau khi dịch; lượt dịch tiếp không xử lý giá trị mới. Bấm hoàn tác lại ghi `旧文字` lên dữ liệu mới của website.

Đề xuất: lưu cặp giá trị gốc và giá trị đã áp dụng. Khi nội dung hiện tại không còn bằng bản dịch do extension ghi, coi đó là cập nhật mới của website. Chỉ hoàn tác khi giá trị hiện tại còn thuộc lượt dịch đó.

### 5. P2 — Shadow DOM dịch được nhưng không hoàn tác được

Vị trí: traversal dịch ở `src/inject/inject.js:805`; hoàn tác ở `1175` và `1193`.

Luồng dịch đi vào open ShadowRoot, nhưng hoàn tác tìm node bằng `document.querySelectorAll` và không duyệt ShadowRoot. Đã xác nhận đoạn `旧文字` trong open shadow root chuyển thành `Chữ cũ` và vẫn là `Chữ cũ` sau hoàn tác.

Đề xuất: dùng danh sách node/thuộc tính đã sửa để hoàn tác, hoặc traversal thống nhất qua mọi open ShadowRoot. Cần kiểm tra riêng cả quan sát nội dung mới và thu thập thuộc tính trong shadow root.

### 6. P2 — Hoàn tác chưa phục hồi thay đổi chống tràn

Vị trí: `src/inject/inject.js:724` và `1175`.

`removeOverflow()` ghi trực tiếp height, min/max-height, width, font-size, padding, white-space và overflow. `undoTranslation()` phục hồi văn bản, thuộc tính và gỡ stylesheet font, nhưng không phục hồi các style này hoặc xóa marker tính toán.

Phát hiện này được xác định từ mã; bài media smoke hiện tại kiểm tra media và văn bản hoàn tác, chưa kiểm tra phục hồi style của khối chữ thông thường. Bản sửa bảo vệ media trước đó không giải quyết đầy đủ việc hoàn tác bố cục.

Đề xuất: lưu từng thuộc tính style trước/sau khi extension sửa. Khi hoàn tác, chỉ trả lại thuộc tính vẫn còn đúng giá trị extension đã ghi, để bảo toàn thay đổi mới do website tạo; dọn marker tương ứng.

### 7. P2 — Một số giao diện báo thành công trước khi xác nhận kết quả

Vị trí: `src/browser_action/popup_exclude.js:19`, `32`; `src/browser_action/popup_editname.js:220`; `src/inject/contextMenu.js:30`.

Trình quản lý ngoại lệ gọi ghi storage rồi báo thành công ngay, không await/catch. Đã tái hiện thông báo `Đã lưu thành công.` xuất hiện trong khi lời gọi ghi vẫn đang chờ. Nếu ghi thất bại thì giao diện vẫn báo thành công.

Theo mã, trình chỉnh tên cũng bỏ qua nội dung phản hồi khi yêu cầu áp dụng vào tab; hàm broadcast không tổng hợp lỗi gửi từng frame. Vì vậy lưu thành công không chứng minh được trang đã nhận và áp dụng tên. Nhánh này chưa được chạy với extension thật.

Đề xuất: tách trạng thái đã lưu và đã áp dụng vào trang; await thao tác ghi, xử lý `runtime.lastError`, kiểm tra phản hồi từng frame và hiển thị kết quả thực tế trước khi tự đóng cửa sổ.

## Tình trạng theo nhóm tính năng

| Nhóm | Kết quả |
| --- | --- |
| Dịch toàn trang, chia batch, cache, retry/timeout | Các nhánh có kiểm thử qua; chưa chứng minh chất lượng hoặc độ sẵn sàng máy chủ thật. Text node quá dài vẫn có thể vượt giới hạn batch vì chỉ chia giữa các node. |
| Tắt/hoàn tác lúc request đang chờ | Bài kiểm tra ngăn kết quả cũ ghi vào DOM qua. Hoàn tác nội dung động, shadow và style còn lỗi như trên. |
| Song ngữ hover/inline/both/off, sửa tên trực tiếp | Các kiểm thử cơ bản và smoke qua. Lưu đồng thời chưa an toàn. |
| Bảo vệ ảnh/video và lớp phủ | Smoke bố cục qua trên trang mẫu; chưa xác nhận mọi site thật. Nhánh proxy là một nguồn khác có thể làm hỏng ảnh/link. |
| Nội dung tải thêm và cập nhật lại nội dung cũ | Có observer, nhưng tái sử dụng node/thuộc tính đã dịch còn lỗi. |
| Dịch vùng chọn và thay vào ô nhập | Có triển khai; thao tác thay sau khi người dùng tiếp tục gõ chưa an toàn. |
| Import/lưu danh sách tên | Có đường đọc file và lưu local; chưa kiểm tra đầy đủ giao diện import. Các đường ghi đồng thời có nguy cơ mất cập nhật. |
| Ngoại lệ và cài đặt popup | Có xử lý cập nhật cài đặt; báo lỗi ghi chưa đầy đủ ở một số giao diện. |
| Menu chuột phải, clipboard, nhiều frame | Có triển khai; chưa kiểm thử extension thật và phản hồi áp dụng chưa đáng tin cậy. |
| Bing/fallback Bing | Có nhánh gọi Microsoft Translator, chưa có header khóa/token hoặc giao diện cấu hình xác thực tương ứng. Chưa đủ bằng chứng coi là tính năng dùng được. |
| Gợi ý tên | Hiện chủ yếu đổi hoa/thường và bỏ dấu; không có logic phiên âm Hán–Việt trong `suggestionEngine.js`. |

Ưu tiên xử lý ba mục P1 trước, sau đó sửa cập nhật/hoàn tác và thêm các tình huống đã tái hiện vào bộ regression chính. Cuối cùng cần kiểm tra bản extension đã nạp trên trình duyệt với site thực tế.
