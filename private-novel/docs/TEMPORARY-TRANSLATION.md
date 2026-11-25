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
