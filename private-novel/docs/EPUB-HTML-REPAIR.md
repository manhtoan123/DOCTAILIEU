# Dung thứ lỗi cú pháp & Làm sạch sâu EPUB HTML — 12/11/2026

## Hành vi đã làm
- **Tự chuẩn hóa dấu `&` trần**: Trong `epubXml()`, tự động thay thế các dấu `&` không thuộc cấu trúc entity hợp lệ (như `Tom & Jerry`, link web `?a=1&b=2`) thành `&amp;` trước khi parse XML.
- **Mở rộng thực thể HTML phổ biến**: Hỗ trợ thêm các entity thường gặp trong truyện và tài liệu web (`trade`, `euro`, `cent`, `pound`, `yen`, `sect`, `deg`, `plusmn`, `times`, `divide`, `hearts`, `clubs`, `spades`, `diams`, `star`...) và đối chiếu không phân biệt hoa thường (`&NBSP;` → `&#160;`).
- **Cơ chế fallback HTML5 tolerant parsing cho chương sách**:
  - Khi phân tích XML nghiêm ngặt (`application/xml`) gặp lỗi cú pháp (thẻ void `<br>`, `<img>`, `<hr>` chưa đóng, thẻ lồng sai thứ tự, v.v.), hàm `epubDoc()` tự động rơi về parser `text/html` chuẩn của trình duyệt.
  - Thuật toán HTML5 Tree Construction tự sửa chữa các thẻ chưa đóng và cấu trúc lồng, tạo cây DOM cô lập (*inert*).
- **Làm sạch sâu cây DOM HTML (Deep HTML Cleaning & Flattening - Phương án 1)**:
  - **Unwrapping vỏ bọc rác**: Tự động bóc toàn bộ các thẻ vỏ bọc thừa `<span>`, `<font>`, `<div>` không mang thuộc tính ngữ nghĩa hoặc kiểu dáng (`el.replaceWith(...el.childNodes)`).
  - **Lọc Style Inline**: Giữ lại các kiểu dáng trực quan văn bản cốt lõi (`color`, `background-color`, `background-image`, `font-weight`, `font-style`, `text-decoration`, `text-align`), loại bỏ các thuộc tính layout thừa làm phình file.
  - **Xóa thẻ rỗng**: Tự động dọn sạch các thẻ `<p></p>`, `<span> </span>` rỗng không chứa chữ hay đa phương tiện.
  - **Chuẩn hóa Text Nodes với `Node.normalize()`**: Tự động gộp các mẩu chữ vụn liền kề nhau thành 1 text node duy nhất cho mỗi đoạn văn, triệt tiêu tình trạng một chương bị băm thành hàng chục ngàn text nodes rác.
  - **Dỡ bỏ giới hạn `nodes.length > 10000`**: Loại bỏ giới hạn cứng 10.000 nodes, chỉ giữ duy nhất giới hạn an toàn 1 chương: `nodes.join('\n').length <= 128.000 ký tự`.
  - **Nới rộng trần kích thước tệp**: Nâng trần XML thô từ 1 MiB lên 16 MiB và CSS lên 2 MiB (100 stylesheet) để chấp nhận các chương sách phong phú.
- **Bảo toàn bất biến an toàn**:
  - Giữ 100% hình ảnh (`<img>` / `data-epub-src`) và màu sắc văn bản (`style="color:..."`).
  - Luôn kiểm tra chặn `<!ENTITY` và `<!DOCTYPE ... [` để triệt tiêu nguy cơ XXE và tấn công Billion Laughs.
  - Giữ nguyên byte gốc và SHA-256 của file EPUB trong IndexedDB `sources`.

## Nguồn tham khảo mã mở
- [Mozilla Readability](https://github.com/mozilla/readability): Ý tưởng unwrap thẻ vỏ bọc (`unwrap`) và loại bỏ phần tử rỗng (`_cleanConditionally`).
- [Calibre E-book Editor](https://github.com/kovidgoyal/calibre): Kỹ thuật dọn dẹp HTML (`clean_html`), lọc style information và gỡ bỏ tag không cần thiết.
- [foliate-js](https://github.com/johnfactotum/foliate-js) (`epub.js`): Giải pháp xử lý tài liệu EPUB linh hoạt giữa `application/xhtml+xml` và `text/html`, kết hợp `Node.normalize()`.
- [HTML5 Specification — Tree Construction](https://html.spec.whatwg.org/multipage/parsing.html#tree-construction): Cơ chế phân tích tài liệu lỗi cú pháp thành DOM cây hoàn chỉnh không gây lỗi sập.

## Bằng chứng kiểm tra
- **Unit & DOM Security Review**: `tests/epub-dom-security-review.test.ts` đạt 5/5 pass (gồm cả kiểm tra chống XXE, bóc tách DOM cô lập, ca kiểm thử HTML lỗi cú pháp, và ca kiểm thử làm sạch sâu HTML unwrap span + normalize + giữ màu + giữ ảnh).
- **EPUB Regression Suite**:
  - `tests/epub-reader-3-independent-review.test.ts`: 8/8 pass.
  - `tests/batch-import-epub.test.ts`: 1/1 pass.
  - `tests/epub-stream-import.test.ts`: 8/8 pass.
  - `tests/epub-persistence-review.test.ts`: 40/40 pass.
- **Build Production**: `tsc -b && tsc -p tsconfig.server.json && vite build` đạt (exit 0), tạo bundle `dist/assets/index-CgZbP9C-.js`.
- **Deploy Cloudflare Pages**:
  - Deployment ID: `48cc2b0c` (URL: `https://48cc2b0c.thu-phong-private.pages.dev`).
  - Canonical URL: `https://thu-phong-private.pages.dev/`.
- **Smoke Production Online**:
  - `smoke_pixiv_production.mjs`: Pass 100% với file EPUB thực tế từ Pixiv Novel của người dùng (`【代投】想艾草了怎么办？请帮帮我触手大人！_28785927.epub`).
  - `smoke_deep_clean_production.mjs`: Pass 100% với file EPUB tổng hợp có hàng trăm đoạn lồng span rác, rỗng, class rác; nhập thành công và mở Reader hiển thị đầy đủ, không phát sinh lỗi.

## Giới hạn còn lại
- Vẫn từ chối nghiêm ngặt các file có khai báo DTD nội bộ hoặc entity ngoài để đảm bảo an toàn hệ thống.
- Chữ thuần của 1 chương vẫn tuân thủ giới hạn hệ thống ≤ 128.000 ký tự để tương thích Cloud D1/R2 và Backup.
- Thiết bị Android thực tế chưa chạy smoke trực tiếp trên phần cứng (chỉ kiểm chứng qua Edge Chromium mô phỏng và trình duyệt máy tính).

## Tự chia spine item quá dài — 12/11/2026

- Mỗi mục EPUB vượt 128.000 ký tự sau làm sạch được chia thành các chương con, ưu tiên ranh giới giữa heading/paragraph/block. Text node đơn lẻ quá dài được chia theo giới hạn UTF-16 mà không tách đôi surrogate pair.
- Mỗi phần giữ một lát DOM được tạo bằng `Range.cloneContents()`, giữ CSS và URL EPUB gốc. Các chương con dùng cùng `epub.path` nguồn và lặp đường dẫn spine liền nhau; thứ tự chương tiếp tục là định danh phần và cloud snapshot vẫn kiểm tra đúng `spine[i] === chapter.epub.path`.
- Tên phần đầu giữ tên mục gốc; phần tiếp theo dùng `· phần 2`, `· phần 3`... Preview cho biết mục sẽ được chia và hiển thị phần đầu.
- Sửa nối UI: `ImportDialog` mount `DocumentPreview` ngay khi chọn EPUB. Trước sửa, component preview đã hỗ trợ tính và báo số phần nhưng chỉ được mount sau bước chuẩn bị PDF/DOCX, nên EPUB vào thẳng nhập và người dùng không thấy cảnh báo trước.
- Tham khảo: [EPUB.js API](https://github.com/futurepress/epub.js/blob/master/documentation/md/API.md) mô hình hóa spine item như Section (thường tương ứng chương), tách nó khỏi locations theo ký tự; [DOM Standard](https://dom.spec.whatwg.org/#dom-range-clonecontents) định nghĩa việc clone nội dung trong DOM Range. Ý tưởng áp dụng/điều chỉnh: giữ spine gốc làm đường dẫn tài nguyên, chia nội dung DOM tại block khi có thể, dùng Range để giữ cấu trúc đoạn khi cắt.
- Kiểm tra cập nhật 12/11: EPUB regression 59/59; build production exit 0 với TEMP/TMP riêng trong `.dsh-tmp`; review độc lập final diff không finding (runtime model/effort chưa xác minh). E2E `epub.spec.ts`: ca hiển thị EPUB và chia chương pass trên Android layout; Chromium desktop timeout tại `page.goto('/')` sau 60 giây. Full `npm.cmd test`: 2.666 pass, 104 skipped, 85 fail trên 49 file; một số hook EPUB timeout khi chạy đồng thời.
- Deploy theo chỉ đạo người dùng: Cloudflare Pages `4dccdc08`, preview `https://4dccdc08.thu-phong-private.pages.dev`, canonical `https://thu-phong-private.pages.dev/`, rollback `48cc2b0c`; Wrangler retry sau API 503, lần hai thành công. Smoke production Edge với browser context mới và EPUB tổng hợp xác nhận banner chia 2 phần, nhập xong 2 chương (70.010/70.000 ký tự) cùng spine path, giữ nguồn 1.218 bytes, bỏ qua manifest ảnh phụ thiếu. `/api/**` được mock 503; request POST `/api/reader-route` bị intercept; 0 request ghi tới cloud thật. Bundle `index-SC8hTwUD.js` và canonical HTML khớp artifact.
- Giới hạn: chưa kiểm Android thật hoặc toàn bộ tính năng khác bị kèm trong deploy dirty working tree. Split tạo điểm ngắt giữa các phần chương trong danh sách Reader; preview hiển thị phần đầu của mục bị chia và cảnh báo tổng số phần. E2E desktop Chromium và full suite vẫn đỏ như trên.

## Manifest có mục ảnh thiếu — 12/11/2026

- `openEpubPackage()` vẫn kiểm tra ID manifest duy nhất và mọi đường dẫn qua bộ kiểm tra path an toàn. Mục phụ không có file trong ZIP bị bỏ qua; nếu spine trỏ tới mục bị thiếu thì nhập vẫn báo mục lục sai. NCX/navigation/cover thiếu cũng không được dùng làm tài nguyên.
- Nguyên nhân được xác nhận trên EPUB người dùng đã chỉ định: 529 mục manifest, trong đó 434 ảnh trỏ tới `.jpg`/`.png` không có trong archive; archive có ảnh WebP. Cả 47 mục spine đều đọc được sau khi bỏ qua entry ảnh thiếu. Chỉ đọc trong bộ nhớ; không ghi vào app hoặc tải lên.
- Regression tổng hợp `epub-manifest-review.test.ts` 3/3; bộ EPUB sau sửa 72/72; build exit 0. Production synthetic smoke sau deploy xác nhận có thể bỏ qua một asset phụ thiếu. Bản user file chỉ đọc trong bộ nhớ, không upload.

## Khắc phục tương thích EPUB đã lưu — 15/11/2026

- Khi mở chương, Reader kiểm lại markup và giữ nguyên ranh giới các text node dùng cho bố cục đã lưu. Bước rút gọn wrapper và gộp node tiếp tục áp dụng cho lúc nhập mới. Hai đường dùng chung bước loại markup nguy hiểm. Tham khảo [DOM Standard của WHATWG](https://github.com/whatwg/dom) và [mô hình resource trong Readium](https://github.com/readium/ts-toolkit).
- Khi chia chương dài, đọc mỗi CSS liên kết một lần rồi gắn vào từng phần theo thứ tự. Reader bỏ các mục CSS liên kết trùng hoàn toàn trong dữ liệu cũ trước khi tính giới hạn CSS. Các block style nội tuyến giữ nguyên. Bản EPUB gốc, dữ liệu chương cũ và thứ tự spine giữ nguyên.
- Edge với dữ liệu tổng hợp xác nhận chương cũ mở đúng ba text node, hai phần mới mỗi phần có một CSS, và phần đã lưu với CSS 300 KiB lặp hai lần vẫn mở được. Test MIME/CSP và sandbox hiện có vẫn pass trong lượt chọn lọc. Chưa triển khai lượt sửa này.

### Chạy E2E EPUB trên bản build

Từ private-novel, chạy npm.cmd run build, đặt $env:EPUB_SELECTED_FILE='' trong phiên PowerShell, sau đó chạy npm.cmd run test:e2e -- --config=playwright.epub-preview.config.ts --workers=1 --reporter=line. Config Edge dùng preview localhost 4177. Fixture dùng IndexedDB trực tiếp, theo mẫu e2e/dictionary-persistence.spec.ts, và chờ giao diện sau domcontentloaded. Hai ca EPUB tổng hợp đạt, gồm Raw/Convert/AI giả lập và tách chương dài. Ca EPUB thật bỏ qua khi không đặt EPUB_SELECTED_FILE.

## Thanh cuộn trong khung EPUB

Reader đo chiều cao chương để dùng thanh cuộn của trang. Bridge đặt cuộn dọc của viewport ở chế độ tự động và bỏ thanh cuộn ép trên body. Nếu nội dung vượt khung, viewport vẫn cuộn được. Smoke Edge đã nhập EPUB mẫu có body ép thanh cuộn, xác nhận khung khớp chiều cao và Bản gốc, Convert, AI giữ bố cục. Build và smoke trước/sau deploy đạt. Pages 92bdfd3f, rollback e98a3fde. Chưa kiểm chứng trên chương của người dùng.

### Tránh lóe nền khi mở chương EPUB

Iframe chỉ hiện sau khi nhận chiều cao từ bridge sau khi đã nạp tài nguyên và áp dụng giao diện. Khi thiếu tín hiệu sau 4 giây, Reader dùng dạng văn bản hiện có và có nút thử lại bố cục. Edge với EPUB mẫu xác nhận khung giữ ẩn khi tin nhắn tới chậm và nền tối đã có khi hiện. Ca bố cục Raw/Convert/AI và ca tín hiệu trễ/mất đạt trên production với API giả lập. Build đạt. Pages 9527e82b, rollback 92bdfd3f. Chưa xác minh chương thực tế trong ảnh.


## Khắc phục nghẽn Convert Worker và lỗi mở chương EPUB — 17/11/2026

### Hành vi đã làm
- **Tăng dung lượng đệm Convert (`convertCache`) cho chương EPUB lớn**:
  - Nâng `CONVERT_CACHE_ENTRY_BYTES` từ 2 MB lên 16 MB và `CONVERT_CACHE_TOTAL_BYTES` từ 16 MB lên 64 MB trong `convert-cache.ts`.
  - Chương EPUB dài (đến 128.000 ký tự, sinh 60.000–90.000 token với payload JSON 6–12 MB) trước đây bị âm thầm từ chối lưu cache do trần 2 MB, nay được lưu đầy đủ vào IndexedDB.
  - Lần mở thứ hai của chương EPUB dài trở thành warm cache hit (~1 ms), triệt tiêu tình trạng lặp lại thông báo "Đang Convert trong Worker…" kéo dài hàng chục giây.
- **Nới lỏng Bridge Timeout trong `EpubFrame.tsx`**:
  - Tăng ngưỡng timeout từ 4 giây lên 10 giây trước khi kích hoạt `onBridgeUnavailable`.
  - Tránh tình trạng hạ cấp giao diện giả (false fallback) khi CPU đang xử lý nặng hoặc thiết bị tải nhiều hình ảnh/font chữ.
- **Thêm nút chuyển nhanh "Đọc dạng văn bản" khi EPUB lỗi**:
  - Tại màn hình báo lỗi của `EpubFrame.tsx`, bổ sung nút `<button onClick={()=>unavailable.current?.()}>Đọc dạng văn bản</button>`.
  - Giúp người dùng không bị kẹt nếu chương EPUB bị lỗi bố cục DOM (`Số đoạn dịch không khớp bố cục EPUB.`) hoặc thiếu tệp gốc.

### Nguồn tham khảo mã mở
- [foliate-js](https://github.com/johnfactotum/foliate-js): Nghiên cứu kiến trúc iframe bridge trong `view.js` và `text-walker.js`, cơ chế bắt tay `postMessage` đa bước và tránh hủy frame quá sớm khi tiến trình render DOM/font chưa hoàn tất.

### Bằng chứng kiểm tra
- **Unit & Regression Tests**:
  - `tests/convert-cache.test.ts`: 6/6 pass (xác nhận warm hit 1 ms, bypass blocked worker).
  - `tests/convert-cache-review.test.ts`: 11/11 pass.
  - `tests/epub-render-security-review.test.ts`: 8/8 pass.
  - `tests/epub-convert.test.ts` & `tests/epub-reader-3-independent-review.test.ts`: 10/10 pass.
- **Build Production**: `tsc -b && tsc -p tsconfig.server.json && vite build` đạt (exit 0), tạo bundle `dist/assets/index-CsCMthbj.js`.
- **Deploy Cloudflare Pages**:
  - Deployment ID: `94bda729` (Preview: `https://94bda729.thu-phong-private.pages.dev`).
  - Canonical URL: `https://thu-phong-private.pages.dev/` (HTTP 200, asset khớp bundle).
- **E2E Playwright (`playwright.epub-preview.config.ts`)**: 5/5 pass, 2 skipped (gồm cả test chia spine item, chuyển đổi chế độ và bridge fallback).

### Giới hạn còn lại
- Lần đầu tiên mở một chương EPUB lớn chưa từng Convert vẫn cần thời gian xử lý thực tế của Worker trước khi được nạp vào cache.
- Chưa đo trực tiếp trên phần cứng Android thật.

## Sửa ngắt giữa từ (`word-break: break-all`) và đồng bộ hash CSP bridge — 22/11/2026

- Một số stylesheet gốc của EPUB tiếng Trung (ví dụ `EPUB/style/default.css` của `/r/10117/1`) đặt `p { word-break: break-all; }`, khiến chữ tiếng Việt ở chế độ Convert/Dịch AI bị cắt ngang giữa từ khi xuống dòng.
- `appearance()` trong [epub-bridge-v2.js](../public/epub-bridge-v2.js) đặt `style.wordBreak = 'normal'` và `style.overflowWrap = 'break-word'` trên các phần tử văn bản của chương, đồng thời chuẩn hóa LF cho `public/epub-bridge-v2.js` và cập nhật `EPUB_BRIDGE_CSP_HASH` trong [auth.ts](../server/auth.ts) (`sha256-xa12DVDBrOf+9C49Q40u6KupjYJELfozR8Fj4YWeIC4=`) để CSP của trang mẹ cho phép thực thi inline bridge trong `srcDoc`.
- Kiểm chứng: `npm.cmd run build` (exit 0, `index-DNWYdPZq.js`), deploy Cloudflare Pages `80743e98` (rollback `fef295ee`), xác minh trực tiếp `/r/10117/1` trên Edge: khung EPUB mở thành công (`height: 18551px`), `getComputedStyle(p).wordBreak === 'normal'` và `overflowWrap === 'break-word'`, 0 lỗi CSP.
