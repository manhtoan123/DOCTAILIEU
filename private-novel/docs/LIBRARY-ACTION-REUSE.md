# Tra cứu thao tác thêm, sửa và xóa truyện

## Áp dụng cho thay đổi sau này

1. Tìm điểm vào tương tự trong mã trước khi thêm màn hình, điều khiển hoặc thao tác. Đối chiếu luồng thực tế từ điểm gọi đến component và dịch vụ, kể cả trạng thái lỗi hoặc điều kiện khóa có liên quan.
2. Dùng lại component hoặc hàm khi đầu vào và hành vi tương thích. Nếu chỉ giống bố cục, chia sẻ phần hiển thị và để điểm gọi truyền nhãn, dữ liệu và callback. Giữ nghiệp vụ tại nơi đang sở hữu điều kiện chạy, hủy, thử lại và ghi dữ liệu.
3. Khi bổ sung vào bản đồ, ghi các điểm gọi, mã đã dùng chung, phần còn đề xuất và khác biệt cần giữ. Nếu tách mã dùng chung, kiểm tra lại các điểm gọi bị ảnh hưởng.

Hai điểm vào là **Tủ sách** và **Phòng tối**. Phòng tối còn có Album và chọn nhiều mục. Các thao tác chung trên một truyện nên có cùng tên nút, biểu mẫu và điều kiện lưu ở cả hai nơi.

### Truyện vừa đọc

Trang chủ **Tủ sách** đặt [RecentReadsShelf](../src/features/library/components/RecentReadsShelf.tsx) bên trái danh sách chính khi đủ chiều rộng. Trên màn hình hẹp, hàng **Truyện vừa đọc** thu gọn mặc định và người đọc có thể mở danh sách để cuộn riêng. [App](../src/App.tsx) truyền mốc chương đã lưu và gọi [buildRecentReadItems](../src/features/library/services/recent-reads.ts) để lấy tối đa bốn truyện đã đọc gần nhất trên thiết bị ngoài Album (giữ cách ly Phòng tối). Các liên kết tiếp tục đọc và mở mục lục dùng `openShelf` như thẻ truyện.

Ẩn một truyện chỉ lưu mốc ẩn trong tùy chọn của trình duyệt. **Hiện lại** khôi phục mục đã ẩn, và truyện tự trở lại khi có mốc đọc mới hơn. Nguồn tham khảo là tủ mốc đọc của [Sáng Tác Việt](https://14.225.254.182/) trong phiên Edge đã đăng nhập và [HistoryScreen của QuickNovel](https://github.com/LagradOst/QuickNovel/blob/c84c5ea980c755149b13f6187798f21709304e71/app/src/main/java/com/lagradost/quicknovel/ui/history/HistoryScreen.kt). Thư Phòng dùng lại thao tác đọc và tra mục lục của mình, với bố cục theo chiều rộng vùng tủ.

| Thao tác | Điểm vào hiện tại | Mã cần dùng lại |
| --- | --- | --- |
| Thêm truyện | Hai màn gọi cùng `ImportDialog` trong [App](../src/App.tsx). Phòng tối truyền Album đang mở qua `initialAlbum`. | Giữ một dialog nhập. Giữ Album đích khi vào từ Phòng tối. |
| Sửa truyện | Menu [BookActions](../src/features/library/components/BookActions.tsx) mở form tên, tác giả và bìa trong App. Thanh quản lý Phòng tối dùng [LibraryManagement](../src/features/library/components/LibraryManagement.tsx), hiện chỉ sửa tên. | Trước khi gom, đối chiếu điều kiện local/cloud trong `renameManagedBook`. Tách biểu mẫu sửa thông tin một truyện để gọi được từ menu và thanh chọn. Đổi tên Album giữ nghiệp vụ riêng. |
| Chọn mục khi quản lý | [LibrarySelectionOverlay](../src/features/library/components/LibrarySelectionOverlay.tsx) phủ thẻ truyện, Album/Series và hàng chương. | Cả hàng đổi trạng thái chọn; checkbox nhận focus và Space. Các liên kết trong mục ngừng nhận thao tác trong lúc quản lý. Sửa và xóa nằm ở thanh thao tác sau khi chọn. |
| Xóa truyện | Menu gọi `removeShelf` trong App. Phòng tối gọi `previewLibraryDeletion` và `executeLibraryDeletion`, dùng được cho một truyện, nhiều truyện hoặc Album. | Lấy [library-management](../src/features/library/services/library-management.ts) làm đầu vào dùng chung. Một mục từ menu có thể vào cùng luồng dưới dạng danh sách một ID. Giữ danh mục mới, kiểm revision và điều kiện local, cloud ACK trước khi dọn local. |

## Điểm vào tham chiếu

- Menu truyện đi từ [LibraryBookCard](../src/features/library/components/LibraryBookCard.tsx) tới `BookActions`. Thanh **Thao tác đã chọn** truyền `bookIds`, `albumPaths` và `action` vào `LibraryManagement`.
- Mẫu xem trước rồi thực hiện trên một truyện là `previewLibraryDeletion([bookId], [], shared)` → hiển thị các mục → `executeLibraryDeletion(plan)` sau thao tác của người dùng. Hàm trả kết quả đã làm và lỗi từng mục để UI thông báo chính xác.
- Kiểm thử khi hợp nhất cần bao phủ cùng một truyện từ hai điểm vào, truyện chỉ ở cloud, dữ liệu đổi sau khi xem trước, và xóa chọn nhiều mục. Hai trạng thái chọn một hoặc nhiều mục có thể trình bày khác nhau, nhưng hành vi trên từng truyện phải đi qua cùng dịch vụ.

Các hàng trên ghi hiện trạng trước khi hợp nhất. Xem phần triển khai bên dưới.

## Kiểm tra lại đồng bộ

Mục xung đột bản đọc dùng chung `createCloudSnapshotWithMetadata` với luồng gửi lên Kho chung, dùng `download` để xuất bản đọc trên thiết bị. [Chi tiết](CLOUD-SYNC-RECOVERY.md)

Tủ sách và Phòng tối dùng cùng danh sách lỗi và hàm `syncCloud` trong [App](../src/App.tsx). Nút thử lại trong [CloudPanel](../src/features/sync-cloud/components/CloudPanel.tsx) cũng gọi hàm này. Các nút trong thư viện nhận yêu cầu trong lúc đồng bộ nền và dùng trạng thái lượt thủ công để tránh xếp trùng. Tái sử dụng lượt đang chạy, kết quả theo truyện và thời gian chờ của Kho chung khi thêm điểm vào. [Hành vi và kiểm tra](CLOUD-SYNC-RECOVERY.md)

## Công cụ AI trong Reader

Cài đặt Dịch AI gọi `AiSettingsWorkspace` để bố trí ba khu vực, dùng lại PromptStockPanel, PolishSettings, NameDiscoverySettings, AiFallbackOrderSettings và AiKeySettings. Popup xung đột dùng Modal và các callback đồng bộ hiện có. Xem [bố cục kho prompt](PROMPT-LIST-1.md).

Trong [Reader](../src/features/reader/components/Reader.tsx), **Công cụ** mở bảng **Trau chuốt Convert** hoặc **Tìm và dịch Name** dưới thanh chọn bản đọc. [ConvertPolishDialog](../src/features/reader/components/ConvertPolishDialog.tsx) và [NameDiscoveryPanel](../src/features/reader/components/NameDiscoveryPanel.tsx) đã dùng chung [name-discovery.css](../src/features/reader/styles/name-discovery.css) cho khung, thanh công cụ và vùng đề xuất.

[AiFallbackOrderSettings](../src/features/ai/components/AiFallbackOrderSettings.tsx) dùng cùng mẫu công tắc checkbox của [AiPanel](../src/features/ai/components/AiPanel.tsx) và giữ nút kéo/lên/xuống trên mỗi hàng. [readReaderAiPreferences](../src/features/ai/types/ai-reader-settings.ts) đưa danh sách đang bật vào luồng Reader TXT/EPUB qua [readingAiModels](../src/features/ai/services/ai-fallback.ts). Xem [cài đặt model dự phòng](AI-FALLBACK-ORDER-SETTINGS.md).

[NameEditDialog](../src/features/names-convert/components/NameEditDialog.tsx) trong Reader dùng chung tra gợi ý Vietphrase và nơi lưu override cục bộ của [PolishTerms](../src/features/reader/components/PolishTerms.tsx). Nút **Lưu nghĩa lên đầu** giữ các nghĩa cũ khi cập nhật cùng khóa qua [prioritizeLocalVietphrase](../src/features/names-convert/services/local-vietphrase.ts). Chi tiết tại [Name STV](NAME-STV-2.md#nghĩa-vietphrase-ưu-tiên).

[BookNamesSettings](../src/features/names-convert/components/BookNamesSettings.tsx) dùng lại [ConvertedTitle](../src/features/names-convert/components/ConvertedTitle.tsx) như AlbumShelf để hiển thị nhãn Album/truyện trong Kho Name. Giá trị option vẫn là mã phạm vi gốc. Xem [phạm vi Name Album](ALBUM-NAMES-M0.md#nhãn-convert-trong-kho-name).

[Dịch tạm](TEMPORARY-TRANSLATION.md) gọi `ReaderProse`, `ReaderParagraphs`, `readerTokenBlocks`, `readerClickedWord`, `WordPopup` và `NameEditDialog` dùng chung với Reader. [TemporaryTranslation](../src/features/names-convert/components/TemporaryTranslation.tsx) giữ Name và văn bản theo vòng đời của trang, nối nút lưu popup vào danh sách Name tạm hoặc đích lưu do người dùng chọn.

Kho Name trong Cài đặt ([BookNamesSettings](../src/features/names-convert/components/BookNamesSettings.tsx)) đã hợp nhất hai tab **Name riêng** và **Name chung 2** sử dụng chung component soạn thảo nhiều dòng [NameBatchEditor](../src/features/names-convert/components/NameBatchEditor.tsx) mở sẵn, rộng hết khung và tối ưu chiều cao trên di động. Bỏ ô tìm, nút thêm từng tên, bảng danh sách từng mục và biểu mẫu hai ô của Name chung 2. Cả hai tab dùng chung 3 thao tác: Nhập file (xem trước trong ô), Lưu nhiều dòng (lưu gộp không xóa các mục đã có), và Xuất bản nháp (.txt). Name riêng chọn truyện theo tên Convert và chỉ nạp Name lưu trực tiếp cho truyện đó (`db.names`), bảo toàn các Name riêng có sẵn (như 13 mục hiện có); Name của Album vẫn áp dụng khi Convert nhưng nằm ngoài ô sửa. Các component cũ không còn dùng (`CommonNamesPanel.tsx`, `NameManager.tsx`) đã được gỡ bỏ; Reader dùng trực tiếp `NameBatchEditor` và tab **Names chung** nội bộ.

- **Cập nhật 22/11/2026 (Tập Name, bảng Name Reader và Dịch tạm)**:
  - [BookNamesSettings](../src/features/names-convert/components/BookNamesSettings.tsx) thêm tab **Tập Name** dùng chung `NameBatchEditor` (định dạng `$中文=Việt`, nhập TXT, xuất bản nháp, lưu theo chủ đề). Dữ liệu Tập Name lưu local-first trong `db.settings` dưới khóa `name-packs:v1` qua [name-packs](../src/features/names-convert/services/name-packs.ts), không đổi schema Dexie hay định dạng backup/cloud sync.
  - [Reader](../src/features/reader/components/Reader.tsx) thay `NameManager` ở nhánh **Name truyện → AI** bằng `NameBatchEditor` mở sẵn, thêm chọn **Tập Name** và nút **Nạp vào bản nháp** dùng `mergeEntriesIntoNameDraft` (giữ dòng đang sửa và nghĩa đã lưu khi trùng khóa, báo số dòng nạp/bỏ qua, chỉ áp dụng khi bấm **Lưu nhiều dòng**). Giữ `readNameScope` và `saveScopedBookNames` (truyện thuộc Album lưu vào kho chung Album, truyện ngoài Album lưu vào kho riêng của truyện) và giữ tab **Names chung**.
  - [TemporaryTranslation](../src/features/names-convert/components/TemporaryTranslation.tsx) dùng chung [NameDiscoveryPanel](../src/features/reader/components/NameDiscoveryPanel.tsx) và `mergeEntriesIntoNameDraft` (giới hạn tối đa 2 request song song).
  - Kiểm tra: `kho-name-rework.test.ts` (4/4), `name-manager.spec.ts` (14/14), `names-settings.spec.ts` (12/12), `stv-ui.spec.ts` (`Name panel keeps hidden draft` 2/2), `temporary-translation.spec.ts` (4/4), build và deploy Pages `82a2fc58` (rollback `63b938e5`), smoke production 2/2 cô lập cloud.
  - **Bổ sung 22/11/2026 (lọc Name chung khỏi ô Name riêng & đồng bộ Tập Name / cài đặt phụ)**: `readCommonNameValueMap` và `filterPrivateScopeNames` trong [scoped-names](../src/features/names-convert/services/scoped-names.ts) ẩn các mục trùng khớp cả khóa + nghĩa với `Names`, `Names2` hoặc `convert-name-list` khi hiển thị ô Name riêng ở `BookNamesSettings`, `Reader` và `TemporaryTranslation` (giữ nguyên các mục truyện tự ghi đè khác nghĩa và không sửa/xóa dữ liệu cũ trong `db.names` hay thay đổi `readEffectiveBookNames`/`createCloudSnapshot`). Đồng thời mở rộng `/api/state` đồng bộ từng Tập Name (`name-pack`), thứ tự model dự phòng (`ai-fallback`), nghĩa Vietphrase ưu tiên (`local-vietphrase`), danh sách khóa Name chung AI (`convert-name-ai-keys`) và prompt công cụ (`ai-tool-settings`). Kiểm tra: unit 112/112, E2E `names-settings.spec.ts` 16/16, build (`index-CzO_dEGP.js`) và deploy Pages `fef295ee` (rollback `0fcc97d6`), SHA-256 live khớp, smoke production 2/2.

| Phần | Khác biệt trong ảnh và mã | Hướng dùng chung |
| --- | --- | --- |
| Tiêu đề và điều khiển | Convert đặt trạng thái cạnh nút đóng, khóa đóng khi chạy hoặc lưu. Name đặt trạng thái dưới tiến độ và chỉ khóa đóng khi lưu. Cả hai dựng lại bộ chọn từ `AI_MODELS` và nút bắt đầu, dừng hoặc thử lại. | Dùng một component khung và thanh điều khiển với vị trí thống nhất cho tiêu đề, nút đóng, model, hành động chính và thông báo. Mỗi công cụ truyền nhãn, callback và điều kiện khóa hiện có. |
| Tiến độ | [PolishPartsBar](../src/features/reader/components/PolishPartsBar.tsx) tô từng phần gốc theo trạng thái và hiện số luồng đang chạy. Name dùng `<progress>`, tính phần đã xử lý bằng số xong cộng số bỏ qua, có mục xem lỗi theo phần. | Dùng chung vị trí thanh tiến độ và dòng đếm xong/tổng. Giữ thông tin phần giữ Convert, số luồng và lý do bỏ qua theo dữ liệu từng công cụ. Thanh phân đoạn của Convert dựa trên vị trí phần gốc, còn Name có thể tách lại phần lỗi. |
| Tìm và duyệt đề xuất | [PolishTerms](../src/features/reader/components/PolishTerms.tsx) và Name đều dùng `normalizeLibrarySearch`, có nút xóa bộ lọc, bộ lọc **Đã chọn** và ô sửa nghĩa. Convert có thêm cột cụm Convert và luôn hiện vùng kết quả. Name chỉ hiện bộ lọc khi có đề xuất và có phần giải thích của AI. | Tách thanh tìm kiếm và nút **Đã chọn** thành component chung, thống nhất vị trí số đếm và thông báo rỗng. Mỗi bảng truyền trường tìm kiếm, số mục chọn và cách xác định đề xuất tương ứng. |
| Lưu và sao chép | Convert lưu Vietphrase cục bộ hoặc Name chung dùng cho AI, và sao chép các mục đã chọn. Name lưu vào kho Name Album hoặc kho riêng của truyện và có danh sách đề xuất để sao chép. | Dùng cùng bố cục chân bảng. Giữ nút, đích lưu, phạm vi sao chép và điều kiện hợp lệ của từng công cụ. |

Khi triển khai, dùng [component React nhận props và children](https://react.dev/learn/passing-props-to-a-component) để chia sẻ bố cục. Hai màn tiếp tục sở hữu luồng chạy, hủy, thử lại và ghi kết quả của mình. Kiểm tra hai bảng trên desktop và mobile ở trạng thái chưa chạy, đang chạy, dừng, có phần bỏ qua, không có kết quả, lọc mục đã chọn và lưu. Kiểm tra đóng bảng và chuyển chương khi đang chạy.

Mục này ghi nhận đối chiếu hai ảnh và mã trước khi hợp nhất.

### Điểm tái sử dụng liên quan

| Phần | Điểm vào hiện tại | Hướng dùng chung |
| --- | --- | --- |
| Tiến độ Dịch AI | [ReaderAiProgress](../src/features/reader/components/ReaderAiProgress.tsx) hiện số phần đã dịch từ `leafProgress`, thanh tiến độ và nút dừng. | Dùng cùng bố cục thanh và số đếm với Tìm và dịch Name và Trau chuốt Convert. Dịch AI truyền tiến độ phần lá, Name truyền số xong và bỏ qua, Convert truyền trạng thái theo phần gốc. Giữ cách báo khi chưa có số liệu và callback dừng của từng công cụ. |
| Bộ chọn model AI | Hai bảng Reader, [AiModelChoice](../src/features/ai/components/AiModelChoice.tsx) và [PromptTrial](../src/features/ai/components/PromptTrial.tsx) đều dựng danh sách tùy chọn từ `AI_MODELS`. | Dùng một component cho ô chọn và danh sách model. Mỗi điểm gọi truyền giá trị, nhãn truy cập, trạng thái khóa và callback. Cài đặt AI tiếp tục xử lý chế độ cố định hoặc dự phòng, Thử prompt tiếp tục xử lý nhiệt độ thử. |
| Tìm truyện | [App](../src/App.tsx) ở Tủ sách và [AlbumShelf](../src/features/library/components/AlbumShelf.tsx) ở Phòng tối đều lọc theo tên gốc, tên Convert, tác giả và Album. Cả hai đã dùng `normalizeLibrarySearch` từ [library-search](../src/features/library/services/library-search.ts). | Đặt hàm khớp thông tin truyện trong `library-search.ts`. Truyền tên hiển thị và từ khóa đã chuẩn hóa. Tủ sách tiếp tục kết hợp kết quả khớp tên chương. Phòng tối tiếp tục lọc các mục Album bằng tên và đường dẫn của Album. |

## Triển khai

- `ImportDialog` tiếp tục nhận `initialAlbum`. Menu truyện và thanh chọn dùng [LibraryManagement](../src/features/library/components/LibraryManagement.tsx) cho sửa tên, tác giả, bìa và xem trước khi xóa. Album dùng luồng đổi tên riêng. Xóa một truyện từ menu đi qua cùng dịch vụ xóa lô với một ID và chờ xác nhận Kho chung trước khi dọn dữ liệu local.
- [AiModelSelect](../src/features/ai/components/AiModelSelect.tsx) cấp danh sách model cho hai công cụ Reader, Cài đặt AI, Thử prompt và [OfflinePreloadPanel](../src/features/ai/components/OfflinePreloadPanel.tsx) (gắn trong `.story-tools` của [StoryDetail](../src/features/library/components/StoryDetail.tsx) cho cả TXT và EPUB, mở nhanh từ nút trong [AiPanel](../src/features/ai/components/AiPanel.tsx) qua `offlinePreloadManager.requestPanelOpen`). [ReaderAiToolPanel](../src/features/reader/components/ReaderAiToolPanel.tsx) dùng chung tiêu đề, thanh điều khiển, nút đóng và bộ lọc giữa Name và Convert. Ô lọc hỗ trợ Escape ngoài phiên nhập IME và giữ focus khi xóa từ khóa.
- [ReaderAiPartProgress](../src/features/reader/components/ReaderAiPartProgress.tsx) dùng chung bố cục và số đếm cho Dịch AI, Name và Convert. Name đếm phần thành công trên thanh và ghi riêng phần bỏ qua. Convert giữ thanh phân đoạn và lý do giữ Convert.
- `matchesLibraryBook` dùng chung cho Tủ sách và Phòng tối. Từ khóa được chuẩn hóa một lần trước vòng lọc. Tủ sách giữ kết quả tên chương và Phòng tối giữ kết quả tên Album. [`App.tsx`](../src/App.tsx) tiền tính chữ ký ngữ cảnh tiêu đề qua [`buildTitleSignatures`](../src/features/library/services/title-signature.ts), gom sách một lượt theo Album qua [`groupBooksByAlbum`](../src/features/library/services/album-tree.ts) tại [`AlbumShelf.tsx`](../src/features/library/components/AlbumShelf.tsx), và tải lười 14 màn hình/bảng ngoài Tủ sách qua `React.lazy` + `Suspense`.

Nguồn tham khảo khi triển khai khung, tiến độ, nút xóa và chuẩn hóa đầu vào trước vòng lọc. [React props và children](https://react.dev/learn/passing-props-to-a-component) · [Radix Progress](https://github.com/radix-ui/primitives/blob/main/packages/react/progress/src/progress.tsx) · [React Aria SearchField](https://github.com/adobe/react-spectrum/blob/main/packages/react-aria/src/searchfield/useSearchField.ts) · [TanStack Table](https://github.com/TanStack/table/blob/main/packages/table-core/src/features/column-filtering/createFilteredRowModel.ts)

### Kiểm tra ngày 16/11/2026

- Build đạt. Bộ ca thư viện có 20 ca quản lý, 7 ca HTTP native cô lập và 3 ca tìm kiếm đạt. Đã review độc lập luồng xóa và điều kiện ghi metadata.
- E2E trên bản dựng đạt 8/8 với Edge desktop và mobile mô phỏng. Bao phủ sửa và xem trước xóa từ hai màn, thử lại phần lỗi Name ở giao diện sáng và tối, lưu Vietphrase và Name chung bằng hai nút riêng. Dùng truyện mẫu và API giả lập. Ca prompt biên tập riêng ở lượt trước dừng vì kỳ vọng câu chữ mặc định khác mã hiện tại.
- Lượt full có 2.797 ca đạt, 55 lỗi và 7 bỏ qua. Chưa phát hành. Các ca đã chạy chưa xác minh đồng bộ metadata lên kho sau khi sửa truyện chỉ có trên cloud. Log trong `.dsh-tmp/reuse-full.log` và `.dsh-tmp/reuse-preview-final.log`.

Kiểm tra Kho Name chung: build đạt, preview 2/2 và production 2/2 trên Edge và Android mô phỏng, dữ liệu 51 mục và API giả lập. Xác nhận phân trang, sửa/xóa, tìm không dấu và giữ bộ lọc khi chuyển phạm vi. Fixture Android lần đầu vào DB trước khi khởi tạo xong, lần chạy chờ đúng version đạt. Pages 9654f841 (trước đó aeb52b14). Log .dsh-tmp/common-name-settings-*.log.

## Link dẫn trên thẻ Album

Trong [CSS thẻ Album](../src/features/library/styles/library.css), hàng Link dẫn nằm dưới hàng tên và avatar ở cả ba kiểu xem, giúp tên tác giả có đủ chỗ trong lưới gọn. [Tham khảo cách ngắt hàng Flexbox](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Flexible_box_layout/Wrapping_items)

[AlbumShelf](../src/features/library/components/AlbumShelf.tsx) hiển thị mục **Link dẫn** trong tiêu đề thẻ Album ở Phòng tôi. Nguồn ảnh cục bộ là favicon của [SXSY](https://sxsy33.com/favicon.ico) và [Pixiv](https://www.pixiv.net/favicon.ico). Liên kết mở Album tách khỏi các liên kết ngoài mở tab mới. [Mẫu thẻ a của MDN](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/a)

Phòng tôi dùng [AlbumProfileImage và AlbumSourceLinks](../src/features/library/components/AlbumLinks.tsx) trên thẻ tác giả và tiêu đề trong Album. Avatar tròn 80 px trên thẻ và 96 px trong Album, ảnh phủ khung và căn tâm. Bấm avatar trên thẻ sẽ mở Album. Nếu ảnh tải lỗi, biểu tượng thư mục hiện lại. Ảnh lấy từ hồ sơ Pixiv, gồm [逸](https://www.pixiv.net/en/users/102669724) và [Coco](https://www.pixiv.net/en/users/43420481).

**Thêm/Sửa link dẫn** trong Album nhận một URL HTTPS mỗi dòng, tối đa 8 link. Tên miền hiện chữ nếu chưa có favicon cục bộ. Danh sách trống lưu trạng thái đã xóa, kể cả link mặc định. [Album registry](../src/features/library/services/album-registry.ts) ghi theo đường dẫn đầy đủ, lưu trường `links` tùy chọn trên Album và giữ link khi đổi tên bằng ID hiện có. [Schema đồng bộ](../src/features/sync-cloud/services/shared-state-schema.ts) kiểm tra URL ở cả trình duyệt và Pages Function. Kho chung dùng bản ghi `albums` và cơ chế CAS/xung đột sẵn có, không có migration. Hai link có sẵn của mỗi tác giả dùng làm mặc định khi trường này chưa được lưu. Bản app cũ cần tải lại trước khi sửa dữ liệu Album để dùng schema có trường link.

Bên trong Album, AlbumShelf xếp các Series theo chiều dọc. Mỗi nhóm hiện tối đa ba truyện xem trước theo lưới tự xuống hàng, co về một cột trên màn hình hẹp. Bấm tên nhóm mở toàn bộ Series. Cụm danh sách tác giả tiếp tục dùng kiểu xem đã chọn. [CSS Grid repeat()](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/repeat)

Mũi tên cạnh tên Series mở tối đa 12 truyện trong cùng lưới, dùng CoverImage để tải bìa khi mở. Mũi tên xoay xuống khi mở và xoay lại khi thu gọn về tối đa ba tên truyện. Bấm tên Series để xem trọn danh sách.

AlbumShelf và LibraryBookCard dùng chung `stripSxsyTitleLabels` để ẩn nhãn nguồn trong tên truyện khi hiển thị. Xem [quy tắc lọc quảng cáo](IMPORT-ADVERTISING-CLEANUP.md).

AlbumShelf hiện trên cùng một dòng số truyện TXT và EPUB. `buildAlbumTree` cộng theo truyện đã khử trùng ID giữa máy và Kho chung, gồm Series con. TXT là bản đọc văn bản và EPUB là bản đọc có bố cục EPUB, gồm PDF/DOCX đã đóng gói để đọc. Danh mục Kho chung chỉ dò định dạng trong metadata file gốc đã sẵn sàng, kể cả EPUB dùng chung. Mục chưa có dữ liệu định dạng hiện số lượng **chưa rõ**. [Calibre-Web dùng metadata định dạng trong danh sách sách](https://github.com/janeczku/calibre-web/blob/master/cps/templates/shelf.html).

Pages b3569689 và D1 0028 đã phát hành. Danh mục giữ nhánh trả về theo revision khi không đổi. Cache cũ được làm mới một lần để có định dạng, và metadata file gốc sẵn sàng làm tăng revision. Luồng multipart dùng hàng từ `UPDATE RETURNING` để xác nhận công bố vì bộ đếm của D1 có thể tính thêm ghi từ trigger. Workerd/R2 cô lập xác nhận công bố mới và phục hồi qua multipart. Xác minh chỉ đọc production qua 18 trang có 1.427 TXT và 291 EPUB. Giao diện đạt desktop, khung 673 px và mobile mô phỏng qua dữ liệu tổng hợp. Log `.dsh-tmp/album-formats-*.log`.

Ảnh hồ sơ [Copness01](https://www.pixiv.net/en/users/16388356) được lưu cục bộ trong `public/album-links/copness-profile.png`. `albumLinkSite` ghép ảnh theo ID hồ sơ Pixiv trong link đã lưu.

AlbumLinksEditor tự lấy ảnh nếu link hồ sơ Pixiv đã lưu có ID chưa có ảnh. Link mới ghi trước, ảnh được xử lý ở nền khi ở trong Album. Mở lại Album cũng thử bổ sung ảnh cho link đã lưu; nếu Pixiv lỗi, link vẫn dùng được. Ảnh tĩnh có sẵn dùng ngay. [Pages Function](../functions/api/pixiv-avatar.ts) nhận ID số, chỉ gọi hồ sơ Pixiv và tải ảnh PNG/JPEG/WebP từ đường dẫn CDN hồ sơ cho phép, giới hạn 512 KiB mỗi phản hồi và tắt chuyển hướng. Trình duyệt xác minh ảnh, lưu descriptor gắn với ID hồ sơ và đồng bộ qua R2/D1 hiện có. Server xác nhận blob tồn tại trong cùng thao tác CAS; không cần migration. [Cloudflare Pages Functions routing](https://developers.cloudflare.com/pages/functions/routing/)

Đợt bổ sung gồm hai cặp link do người dùng cung cấp (Đêm không thể say giấc và DeathFish) và bốn hồ sơ Pixiv đã khớp tên tác giả trên tác phẩm: [正义人](https://www.pixiv.net/en/users/14036389), [花奇妙](https://www.pixiv.net/en/users/101659742), [你的性癖手册](https://www.pixiv.net/en/users/77841520), [黑月何时嚎叫？](https://www.pixiv.net/en/users/51854218). Link mặc định không ghi đè link người dùng đã lưu.

Kiểm tra production 18/11/2026: hồ sơ công khai Pixiv trả 403 khi Pages gọi API hồ sơ, nên ảnh tự động cho ID chưa có ảnh cục bộ chưa hoạt động online. Trình duyệt thử đọc trực tiếp cũng thiếu header CORS. Luồng lấy ảnh/đồng bộ đạt qua upstream giả lập trên Workerd và hai phiên trình duyệt. Các ảnh đã xác minh và đóng gói hiển thị được độc lập với API Pixiv.


## Bố cục Danh sách và Lưới truyện

Chỉnh CSS library cho LibraryBookCard: Danh sách tăng bìa lên 76×102 px desktop và 64×88 px mobile; Lưới dùng bìa nhỏ bên trái, tiêu đề hai dòng, metadata một dòng, tối đa ba cột theo chiều rộng có sẵn. Dựa trên bố cục ảnh tham khảo người dùng, giữ nội dung và thao tác. Build/diff/Impeccable đạt; preview và production đều 2/2, Edge desktop và Pixel 7 mô phỏng, viewport 320/390/860/1280, smoke online có bìa thật từ fixture tổng hợp và ba theme, API bị chặn. Pages 3984f097, rollback f8305473, canonical index-C4Oi3HUM.js. Log .dsh-tmp/library-view-{build,preview,deploy,production}.log.

[LibrarySearchSelect](../src/features/library/components/LibrarySearchSelect.tsx) lọc bộ chọn Album/Truyện trong Kho Name, Dịch tạm, phạm vi mẫu prompt và Sao lưu. Tái dùng `normalizeLibrarySearch` để khớp không dấu, theo tên gốc hoặc tiêu đề hiển thị có sẵn. Kho Name còn tìm theo tên các truyện trong Album và tên Album đã Convert khi bản Convert cục bộ có kết quả. Gõ tìm giữ nguyên lựa chọn hiện tại, chỉ đổi phạm vi khi chọn trong danh sách.

Bộ chọn dùng một thanh nhập, mở danh sách khi bấm hoặc lấy nét. Enter chọn mục đang trỏ, Esc đóng danh sách và khôi phục nhãn đã chọn. Các thanh tìm kiếm độc lập tiếp tục phục vụ lọc nội dung tại chỗ. [Mẫu combobox W3C](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/)
Ảnh Album Vẩy nước (洒水) lấy từ [hồ sơ Pixiv 58525327](https://www.pixiv.net/en/users/58525327) và dùng asset cục bộ theo ID. Build và render ảnh 133×170 trên Pages eeeb2eb4 đã kiểm qua trình duyệt.


## Nguồn nhúng truyện từ Web (`EmbedWebSource`)

- **Thành phần & vị trí**: `EmbedWebSource` (`src/features/import-export/components/EmbedWebSource.tsx`) gắn trong `StoryDetail` cho truyện TXT (`!book.epub`), lưu metadata `book-source:<bookId>` qua `shared-state`.
- **Chiến lược lấy mục lục & chương**: Ưu tiên cầu nối phiên trình duyệt STV17 (`stv17-web-source`) rồi fallback về `POST /api/web-source` (chống SSRF; hỗ trợ `ixdzs8` `POST /novel/clist/` kèm fallback HTML TOC, Pixiv series API, và trích xuất thẻ `<a>` trang mục lục).
- **Đối chiếu an toàn & ghi nối tiếp**: `matchNewRemoteChapters` đối chiếu chuỗi tiêu đề cuối (1–5 chương gần nhất) trước khi dùng mốc đếm số lượng có xác nhận thủ công khi khác ngôn ngữ. Các chương mới tải về được ghi qua `appendWebChapters` (`src/features/import-export/services/chapter-append.ts`) tái sử dụng `makeAppendRecords`, `SourceFile` kiểm SHA-256 và transaction Dexie nguyên tử, giữ nguyên tiến độ đọc và AI cache.

## Lưu từ Dịch tạm vào Phòng tối

[TemporaryTranslation](../src/features/names-convert/components/TemporaryTranslation.tsx) gọi [saveTemporaryBookToAlbum](../src/features/import-export/services/save-temporary-book.ts) khi người dùng bấm lưu. Luồng dùng `StreamingSplitter` tách chương, `packageDocument` và `importEpub` cho nội dung có ảnh, rồi `commitAlbumImports` đưa truyện đã nhập vào album PIXIV hoặc album được chọn. Kiểm tra qua [luồng STV17](../e2e/stv17-integration.spec.ts) trên desktop và Android mô phỏng.


## Tủ Truyện vừa đọc (`RecentReadsShelf`)

- **Thành phần & vị trí:** [RecentReadsShelf](../src/features/library/components/RecentReadsShelf.tsx) kết hợp [recent-reads.ts](../src/features/library/services/recent-reads.ts) gắn trong `.library-shelf-layout` của [App](../src/App.tsx) ở trang chủ Tủ sách (`/`), thay thế thẻ đơn `RecentReadCard`.
- **Tái sử dụng & bảo toàn:** Dùng chung `NavigationLink`, `CoverImage`, `readerRoutePath`, `stripSxsyTitleLabels`, `.cover-progress-bar` và hệ token `--ui-*` (Trắng/Giấy/Tối). Chỉ lọc truyện cục bộ ngoài Album (`!book.album`) để bảo toàn cách ly Phòng tối; hiển thị tối đa 4 truyện mới đọc nhất (`RECENT_READS_LIMIT = 4`) kèm mốc chương, thanh/số `%` và huy hiệu `AI`. Nút ẩn lưu cục bộ `thu-phong-recent-dismissed:v1` (có `Hiện lại`) mà không sửa hay xóa `db.progress`.

## Bố cục Phòng tối (`/phong-toi` và bên trong Album)

- **Bỏ thanh cây bên trái:** [App](../src/App.tsx) không gắn `AlbumTreeSidebar` vào `AppShellLayout`, giữ toàn bộ chiều rộng nội dung cho thẻ tác giả và cấu trúc bên trong Album (bảo toàn phân cấp **Tác giả (Album) → Series (Album con) → Truyện → Chương**).
- **Khối đầu trang Album (`.dark-album-hero`) và thanh tìm kiếm thống nhất:** Khi vào bất kỳ Album nào (kể cả Album chỉ có Series con), breadcrumb `< Phòng tối`, ảnh/monogram tác giả, thống kê `TXT · EPUB · Album con`, thao tác chính và hàng link dẫn được gom vào `.dark-album-hero`. Ngay bên dưới luôn hiển thị `.library-toolbar` (`Tìm truyện, tác giả hoặc chương…` + bộ lọc sắp xếp + `Lưới | Danh sách | Thu gọn`) thống nhất trước khu vực **Series** và **Truyện ngoài Series**.
- **Thẻ tác giả, Series và lớp chọn quản lý:** [AlbumLinks](../src/features/library/components/AlbumLinks.tsx) thay emoji thư mục bằng monogram chữ serif cho tác giả chưa có ảnh và biểu tượng SVG thư mục cho Series; các link dẫn hiển thị dạng chip gọn (favicon 16px + tên miền). [AlbumShelf](../src/features/library/components/AlbumShelf.tsx) dùng SVG chevron, đặt huy hiệu `Đọc tiếp →` thẳng hàng bên phải, và sắp lưới Series bằng `repeat(auto-fit, minmax(min(100%, 280px), 1fr))` để 1–2 truyện tự lấp cân hàng. [LibrarySelectionOverlay](../src/features/library/components/LibrarySelectionOverlay.tsx) import trực tiếp [library-management.css](../src/features/library/styles/library-management.css) để lớp chọn phủ đúng ngay cả trước khi `LibraryManagement` tải lười.
- **Kiểm tra & phát hành 27/11/2026:** Đã hợp nhất vào bản phát hành cuối cùng **Pages `1597b01b`** (`index-s4LDUGGj.js`) + **Android OTA `v0.5.2`** (`0.5.2-20261127`), dọn tệp `AlbumTreeSidebar.tsx` và `.album-tree-*` thừa, đạt `11/11` file unit (`74/74`), `17/17` spec E2E (`118 passed, 0 failed, 6 skipped`) và smoke production cô lập cloud trên Desktop + Pixel 7.


### Tách biệt chế độ Lưới và Danh sách ở màn hẹp (27/11/2026)

- **Tủ sách & bên trong Album ([library.css](../src/features/library/styles/library.css)):** Đặt `container-type: inline-size` trên `.library-shelf-main`. Khi màn hình `<= 768px` hoặc khung chứa `<= 619px` (kể cả cửa sổ Web chia đôi có `RecentReadsShelf`), chế độ **Lưới (`.cover-shelf`)** chuyển sang lưới **2 cột** (`< 460px`, kể cả `320px`) hoặc **3 cột** (`460–619px` / `540–768px`) với thẻ bìa đứng (`flex-direction: column`, bìa `aspect-ratio: 3/4`, tiêu đề 2 dòng `13.5px`, ẩn tên gốc Hán để gọn mắt, giữ `Mở sách →` và `⋯`). Chế độ **Danh sách (`.list-shelf`)** giữ 1 cột khung liền mạch với bìa nhỏ bên trái (`54×74px`), hiện đủ tiêu đề + tên gốc Hán + tác giả/chương/tiến độ và bỏ gạch chia thừa trên hàng thao tác.
- **Phòng tối (`AlbumShelf`) trên `<= 768px`:** **Lưới gọn (`.album-view-grid`)** thành lưới **2–3 cột** thẻ tác giả gọn (avatar `40px`, ẩn mũi tên & chip link dẫn, giữ 1 truyện xem trước + `Xem thêm`); **Danh sách (`.album-view-list`)** thành khối danh sách liền mạch có đường phân cách mỏng và truyện xem trước thụt lề dưới mỗi tác giả; **Chi tiết (`.album-view-detail`)** giữ thẻ đầy đủ 1 cột.
- **Kiểm tra & phát hành:** `impeccable detect` `0` cảnh báo; `VITE_TTS_GATEWAY=capcut-v2 npm.cmd run build` exit `0` (`index-BEgnVpyx.js`, `index-BJ-hfC8W.css`); E2E `shelf-title-readability`, `shelf-minimal-v2`, `cloud-catalog`, `dark-room`, `ui-theme`, `recent-reads` đạt `22/22` (`chromium` + `android-layout`); deploy Cloudflare Pages **`b4c7e5b6`** (rollback `d525aba3`), smoke production cô lập cloud trên `320px`, `390px` (Trắng/Giấy/Tối), `880px`, `1280px` và `/phong-toi`. Android APK chưa phát hành gói OTA mới trong đợt này.
