# Dịch tạm

- Mục **Dịch tạm** trong điều hướng chính mở `/dich-tam`. Văn bản gốc, Name tạm và các tùy chọn nằm trong một khối thu gọn. Bấm Dịch để thu khối nhập và cuộn tới **Chương đọc thử**, với Sao chép và Tải bản Convert TXT trên thanh công cụ.
- **Name tạm** nhận `$chữ Trung=nghĩa Việt` theo dòng và có nhập/xuất TXT. Bấm một từ trong chương đọc thử để mở **Chỉnh Name**. Nút ✓ sửa một vị trí, nút lưu ở từng hàng ghi Name tạm và dịch lại. Hộp **Thêm name/Chỉnh name** cho phép chọn rõ Lưu vào Album hoặc Lưu vào Name chung 2.
- Dùng [Worker và từ điển Convert cục bộ](../src/features/names-convert/services/language-client.ts), parser Name hiện có và [sửa tạm theo vùng nguồn](../src/features/reader/services/reader-word-edit.ts). Văn bản, Name tạm và kết quả nằm trong bộ nhớ trang. Luồng này bỏ qua đọc và ghi cache Convert của Reader, không tạo dữ liệu truyện.
- Giới hạn nhập 1.000.000 đơn vị UTF-16 cho văn bản và 256.000 cho danh sách Name tạm. Kết quả dùng cùng [ReaderProse, ReaderParagraphs và readerTokenBlocks](../src/features/reader/components/ReaderProse.tsx) của chương TXT, cùng [WordPopup](../src/features/reader/components/WordPopup.tsx) và cấu hình hiển thị Reader. Giới hạn tải kết quả dài chưa được đo trên điện thoại thật.
- Tham khảo cách bố trí văn bản nguồn, bộ chọn nhiều nghĩa, Name List và kết quả của [VietPhrase zxc](https://vietphrase.zxc.io.vn/) và file `D:\linh tinh\tm\truyen\vietphrase.zxc.io.vn\index.html` ở chế độ chỉ đọc. Dùng các dịch vụ và token của app khi triển khai.

Build workspace và build phát hành đạt. Unit định tuyến/Worker/cache 43/43 ở lần thêm trang. Sau khi bổ sung sửa Name từ Kết quả, preview bản phát hành 2/2 và production 2/2 trên Edge desktop và Android mô phỏng. Kiểm bấm từ, áp dụng riêng một chỗ, thêm/cập nhật Name tạm không tạo dòng trùng, dịch lại, tải TXT, không tạo DB cache và tải lại trả về ô trống. Smoke dùng từ điển mẫu và chặn API. Pages b4ff2a6b (rollback cf39ce2a), canonical index-BfPtLnL2.js. Bản dựng cách ly giữ Kho Name theo bản production trước. Nhật ký .dsh-tmp/temporary-translation-*.log. Chưa thử Android thật hoặc văn bản sát giới hạn.

- **Cập nhật 17/11/2026**:
  - Tự động nạp bộ từ điển mặc định (`installDefaultDictionaries`) khi vào trang hoặc trước khi Convert nếu máy chưa có từ điển.
  - Mở rộng xử lý ngoặc góc `「`, `『` và `」`, `』` vào bộ tách từ, chuẩn hóa dấu câu và viết hoa câu như bản Convert của Reader.
  - Thêm tùy chọn chọn truyện từ Tủ sách để kế thừa Name riêng của truyện khi dịch tạm và nút nạp nhanh Name vào ô soạn thảo.
  - Hỗ trợ Convert tạm thời trên cả thiết bị cục bộ và máy chủ riêng (`backend === 'server'`).
  - Đổi toàn bộ nhãn "Kết quả" thành "Bản Convert" (tiêu đề, placeholder, nút tải TXT).
  - Mọi từ trong Bản Convert đều có thể bấm để mở popup (không giới hạn chỉ chữ Hán).
  - Thêm nút mở rộng cụm từ `← Thêm chữ trước` / `Thêm chữ sau →` trong popup để gộp nhanh tên nhiều chữ.
  - Lưu Name với 4 tùy chọn: Lưu vào Album, Lưu vào Name chung 2, Thêm vào Name tạm, Sửa riêng vị trí này.
  - Đã triển khai Cloudflare Pages `7922a0ba.thu-phong-private.pages.dev`.

## Chương đọc thử

Trang Dịch tạm dùng phần render TXT được chuyển từ Reader và giữ luồng Convert hiện tại. Chương đọc thử dùng theme và cấu hình chữ của Reader. Nút Quản lý mở ô Name tạm, còn lựa chọn lưu Album và Name chung 2 nằm trong hộp Thêm name. Đây là phần nối riêng vì Reader có ID truyện/chương còn Dịch tạm giữ nội dung theo phiên trang.

Build trước/sau exit 0. Unit tập trung 70/70. E2E Reader trên preview có cùng 8 lỗi baseline trong 14 ca, gồm 2 kỳ vọng màu cũ và 6 lượt nhập module `/src` không có trên bản dựng. Vite dev bị timeout khi mở trang. Luồng tổng hợp trước/sau chụp ở 1280×800 và 360×800. Luồng mới chạy preview 2/2 và production 2/2 với API chặn. Đã thử sao chép, tải TXT, mở rộng, Name tạm và lưu Name chung 2. Chưa thử trên Android thật, văn bản sát giới hạn hoặc lưu Album trong smoke.

Pages `af8b5e7b`, bundle `index-DXRqlxXi.js`. Log và ảnh ở `.dsh-tmp/reader-preview-*` và `.dsh-tmp/dich-tam-*.png`.

- **Cập nhật 22/11/2026**:
  - Bỏ bộ chọn Kiểu dịch và checkbox VietPhrase nhiều nghĩa trong `TemporaryTranslation.tsx`; cố định mọi lần Convert ở `mode: 'vietphrase'` và `multipleMeanings: false`. Giữ **Áp dụng Name riêng**, ô **Name tạm** và thứ tự ưu tiên Name hiện có.
  - Đặt nút **Tìm và dịch Name** bên phải thanh công cụ **Bản Convert** (xuống hàng trên màn hình hẹp), chỉ bật khi có văn bản gốc và chỉ chạy khi người dùng bấm.
  - Dùng chung `NameDiscoveryPanel` và `AiNameDiscoveryRun` với trần tối đa 2 key đồng thời (`maxConcurrency = 2`), chạy được cả khi Tủ sách trống (dùng ID phiên tổng hợp). Đổi nguồn hoặc rời trang hủy lượt chạy và bỏ qua phản hồi cũ.
  - Hành động **Thêm vào Name tạm** chỉ gộp dòng đã chọn qua `mergeEntriesIntoNameDraft` (giữ nghĩa đã nhập khi trùng khóa) rồi gọi lại luồng Convert.
  - Kiểm tra: unit `convert-temporary.test.ts` (4/4), `ai-name-discovery.test.ts` (28/28), E2E `temporary-translation.spec.ts` (4/4 desktop + Pixel 7 mô phỏng, AI giả lập, 3 theme), `npm.cmd run build` đạt (`index-OQBLJsr8.js`, `index-GqyLOkEx.css`). Đã deploy Pages `82a2fc58` (rollback `63b938e5`), SHA-256 live khớp `dist/`, smoke production 2/2 với `/api/**` cô lập và AI giả lập. Giới hạn: chưa thử AI upstream thật hoặc Android thật.


## Tích hợp STV17, tải URL & Pixiv Novel (v1.8.0)

- **Tập Name mặc định `STV17`**: `/dich-tam` chọn mặc định Tập Name `STV17` (`STV17_NAME_PACK_ID = 'stv17'`) nhưng luôn giữ ô `Danh sách Name tạm` trống khi tải lại trang.
- **Lưu nhanh vào Tập `STV17`**: Nút `Lưu vào tập STV17` ở thanh Name tạm và hành động `Lưu vào tập "STV17"` trong `NameEditDialog` cập nhật Dexie + phát cầu nối `window.postMessage` (`stv17-pack-updated`) để tiện ích STV17 nhận ngay lập tức, đồng thời đồng bộ 2 chiều qua D1 (`/api/stv17/sync` và `/api/state`).
- **Tải văn bản từ URL (`Lấy text & Dịch`)**: Ưu tiên tải qua phiên duyệt web của STV17 (`stv17-web-fetch`), sau đó rơi về endpoint có kiểm soát SSRF `POST /api/web-fetch` (hỗ trợ Pixiv novel markup cleanup, `ixdzs8` và trang HTML tiếng Trung GB18030/UTF-8), rồi Convert ngay.
- **Tích hợp `Pixiv Novel -> File Clipboard` & gửi nhanh `Dịch tạm [Ctrl+Shift+D]`**: Nút trên widget nổi Pixiv và menu chuột phải `Gửi sang Dịch tạm (Thư Phòng)` gửi văn bản kèm tiêu đề/URL qua `thuPhongBridge.js` tới `/dich-tam` để dịch ngay.
- **Quản lý bản phát hành & Ngoại lệ STV17**: `/settings/about` hiển thị `Stv17ExtensionPanel` tải gói ZIP STV17 từ R2 (`/api/stv17/release`) và chỉnh sửa Ngoại Lệ STV17 đồng bộ 2 chiều.

## Ảnh Pixiv và lưu vào album PIXIV (STV17 v1.8.1)

- Trên điện thoại, bấm nút **STV** ở Pixiv để mở các thao tác, rồi chọn **Dịch tạm**. Tiện ích gửi văn bản, tác giả, URL nguồn và ảnh kèm theo. Dịch tạm nhận ảnh bìa và ảnh minh họa, hiển thị trong phần đọc thử.
- **Lưu vào album "PIXIV"** đưa văn bản nguồn và ảnh đã tải vào Phòng tối. Truyện có ảnh được lưu thành EPUB có ảnh nhúng. Truyện chỉ có chữ được lưu dạng TXT. Trang báo số ảnh tải lỗi và cho mở truyện hoặc album sau khi lưu.
- STV17 giữ thay đổi Name và Ngoại lệ chưa được máy chủ xác nhận để đối chiếu ở lượt đồng bộ sau. Pages chuyển preflight của tiện ích tới endpoint STV17 khi Android API đang bật.
- Pages `cb7627fb`. Kiểm tra build, 54 test STV17, 21 unit Thư Phòng và 12 E2E desktop/Android mô phỏng. Production trả preflight 204, tải ZIP 1.8.1 đúng SHA-256 và chạy thành công luồng EPUB với ảnh mẫu trên hai bố cục. Kiểm thử trình duyệt dùng dữ liệu mẫu và chặn ghi cloud. Chưa kiểm phiên Pixiv đăng nhập hoặc điện thoại thật.

## Thiết kế lại giao diện & tối ưu hiệu suất Dịch tạm (27/11/2026)

- **Bố cục gọn theo luồng làm việc thật** ([TemporaryTranslation.tsx](../src/features/names-convert/components/TemporaryTranslation.tsx), [temporary-translation.css](../src/features/names-convert/styles/temporary-translation.css)):
  - Gỡ khối `<details>` lồng thừa và đoạn mô tả dài ở đầu trang; thay bằng tiêu đề gọn kèm huy hiệu tập Name đang áp dụng và trạng thái nối STV17.
  - Tổ chức lại cột nhập thành 3 phần rành mạch không lồng thẻ: **(1) Văn bản nguồn** (thanh dán link nhanh + ô văn bản gốc rộng hơn có đếm ký tự + nút chính `Dịch` và nhóm phụ `Mở TXT / Thêm ảnh / Xóa văn bản`), **(2) Name tạm** (gom chung bộ chọn `Tập Name`, `Áp dụng Name riêng` và ô `Name tạm` vào một khối thống nhất với phân cấp nút rõ ràng), **(3) Thông tin lưu vào Phòng tối** (thu gọn mặc định dạng `<details>` kèm tóm tắt `Album: PIXIV`, mở ra khi cần sửa tiêu đề/tác giả/album).
  - Khung **Đọc thử**: gom thanh công cụ gọn trên 1 hàng ở desktop và lưới 2×2 cân đối ở mobile, nút bám theo nền giấy Reader (`--rd-ink`/`--rd-bg`).
- **Tối ưu hiệu suất React:**
  - Tách `TemporaryPreviewCanvas` bọc `React.memo` và memo hóa `settings`/`previewStyle`, tránh re-render toàn bộ `<ReaderParagraphs>` khi người dùng gõ trong ô link, Name tạm hoặc thông tin lưu.
  - Memo hóa `packEntryCounts`, `libraryBookOptions`, `inferredTitle` (chỉ quét phần đầu `2.000` ký tự thay vì toàn bộ văn bản tới 1 triệu ký tự) và dùng `packsRef` để không đăng ký lại cầu nối STV17 mỗi lần cập nhật tập Name.
- **Kiểm chứng & phát hành:** `impeccable detect --json` `0` lỗi; Unit `convert-temporary` + `save-temporary-book` đạt `8/8`; `VITE_TTS_GATEWAY=capcut-v2 npm.cmd run build` đạt; E2E `temporary-translation.spec.ts` + `stv17-integration.spec.ts` đạt `12/12` (`chromium` + `android-layout`). Deploy Pages **`47cf8fe5`** (rollback `346dc017`) + Android OTA **`v0.5.14`** (`0.5.14-20261127`, `2.159.521` byte, SHA `f7d311c2...`), smoke production cô lập cloud đạt `0px` tràn ngang trên cả 3 theme Trắng/Giấy/Tối (desktop `1280×800` & mobile `390×844`). Giới hạn: chưa đo thời gian gõ trên máy Android vật lý với văn bản sát giới hạn 1 triệu ký tự.
