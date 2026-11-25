# Tra cứu mã dùng chung cho tài liệu và chương

Khi sửa hoặc thêm một luồng có chia chương, tìm màn đang làm cùng việc trong bảng dưới đây. Giữ cùng ý nghĩa cho cách chọn tệp, quy tắc chia, xem trước, tiến độ và hủy. Màn gọi quyết định làm gì với kết quả sau khi chia.

## Tra cứu nhanh

| Việc cần làm | Mã đang dùng | Phần còn lặp hoặc khác |
| --- | --- | --- |
| Chọn encoding, regex và giới hạn chương TXT | [ChapterSplitPreview và ChapterLimit](../src/features/import-export/components/ChapterSplitPreview.tsx) dùng chung cho nhập một tệp, nhập nhiều tệp, nhập thư mục và xuất ZIP | [ImportDialog](../src/features/import-export/components/ImportDialog.tsx), [FolderImportDialog](../src/features/import-export/components/FolderImportDialog.tsx) và [UpdateTxt](../src/features/import-export/components/UpdateTxt.tsx) tự dựng ô cấu hình và điều kiện cho phép chạy. [BatchImportDialog](../src/features/import-export/components/BatchImportDialog.tsx) chỉ giữ ô Regex tùy chỉnh (mặc định tự dò encoding, trần 128.000 ký tự và Album theo ngữ cảnh) và dùng `batchBookTitle` ([batch-import.ts](../src/features/import-export/services/batch-import.ts)) + [ConvertedTitle](../src/features/names-convert/components/ConvertedTitle.tsx) để hiển thị danh sách xem trước. Riêng luồng thêm chương có bản xem trước đối chiếu mốc. |
| Đọc TXT, tạo danh sách chương, báo tiến độ và hủy | [import.worker.ts](../src/workers/import.worker.ts) dùng [StreamingSplitter](../src/features/import-export/services/splitter.ts), [custom-regex](../src/features/import-export/services/custom-regex.ts), [text-encoding](../src/features/import-export/services/text-encoding.ts) và [txt-import-progress](../src/features/import-export/services/txt-import-progress.ts) | Màn xem trước, [importer](../src/features/import-export/services/importer.ts) và [exportOriginalTxt](../src/features/import-export/services/original-txt-preview.ts) tự tạo worker, xử lý lỗi và dừng worker. Import có bước ACK theo lô khi ghi staging. Giữ bước đó khi hợp nhất vòng đời worker. `compileCustomRegex` và `findLineCustomMatches` dùng chung cho `ChapterSplitPreview`, `StreamingSplitter` và `scanAnthology` ([anthology.ts](../src/features/import-export/services/anthology.ts)) để hỗ trợ Lookbehind xuyên/giữa dòng và cờ `/pattern/imsv`. |
| Nhập TXT theo thư mục | [prepareFolderSelection](../src/features/import-export/services/folder-selection.ts) gọi `importFiles` và chuyển regex qua worker | [importFolderGroup](../src/features/import-export/services/folder-import.ts) là đường cũ dùng splitter riêng và còn test gọi trực tiếp. Khi dọn cần kiểm các caller và invariant của cách nhóm tệp. Không dùng đường cũ làm mẫu cho UI mới. |
| Xem trước và chia chương EPUB | [planEpubBooks](../src/features/import-export/services/epub-anthology.ts) lấy mốc từ Navigation/fragment; nhận diện nhóm spine `page_N_M` và titlepage tương ứng khi toàn cấu trúc khớp; EPUB không có mục lục dùng spine. [stageEpub](../src/features/import-export/services/epub-import.ts) ghép titlepage vào chương đầu và giữ resource path/CSS. [DocumentPreview](../src/features/import-export/components/DocumentPreview.tsx) nhận các đoạn đã lập kế hoạch. | [ImportDialog](../src/features/import-export/components/ImportDialog.tsx), nhập đơn, [batch-import](../src/features/import-export/services/batch-import.ts) và folder dùng cùng `importEpub`; nhóm mục lục/filename nhiều tầng có thể tách thành truyện riêng. EPUB/PDF/DOCX tiếp tục dùng DocumentPreview chung; DOC chưa có bộ đọc. Chi tiết: [EPUB-ANTHOLOGY](EPUB-ANTHOLOGY.md). |
| Tách EPUB thành nhiều truyện | [epubSplitLevels và planEpubAnthology](../src/features/import-export/services/epub-anthology.ts) dùng mốc cùng cấp trong cây mục lục. [importEpubAnthology](../src/features/import-export/services/epub-import.ts) nhận cùng cấp khi nhập và giữ file gốc dùng chung. | [ImportDialog](../src/features/import-export/components/ImportDialog.tsx) đặt nút tách dưới bản xem trước theo vị trí nút TXT. Chế độ tự nhận diện tiếp tục giữ Series và ghép gói ảnh. Cấp chọn thủ công lấy mỗi mốc hợp lệ làm đầu một truyện, giữ phần dẫn đầu trong truyện đầu. |
| Tải một Blob xuống máy | [download trong backup.ts](../src/features/import-export/services/backup.ts#L38) là ví dụ tạo URL và thu hồi sau khi tải | [OriginalFiles](../src/features/sync-cloud/components/OriginalFiles.tsx) và UpdateTxt cũng tạo thẻ tải riêng. Có thể dùng chung bước tải Blob. Giữ kiểm tra chủ tệp, SHA và trạng thái tải ở caller. URL hiển thị ảnh hoặc phát âm thanh có vòng đời khác. |

## Mẫu đang chạy

Xem [ImportDialog](../src/features/import-export/components/ImportDialog.tsx) để lấy mẫu lắp khối xem trước với các thuộc tính thực tế:

```tsx
<ChapterSplitPreview
  files={previewFiles}
  encoding={files.length ? encoding : 'utf-8'}
  pattern={pattern}
  maxChars={effectiveMaxChars}
  onValidity={setPreviewValid}
/>
```

Xem nhánh kéo TXT gốc trong [UpdateTxt](../src/features/import-export/components/UpdateTxt.tsx) để lấy mẫu xuất ZIP bằng `exportOriginalTxt(file, pattern, maxChars, signal, onProgress)`. Chế độ xuất hiện tự dò encoding và không ghi thư viện. [Hướng dẫn và bằng chứng phát hành](TXT-ORIGINAL-RESPLIT.md).

## Thiết kế dùng chung cần hướng tới

[`DocumentPreview`](../src/features/import-export/components/DocumentPreview.tsx) giới hạn đọc ảnh theo chương và giữ phần chữ khi thiếu ảnh. Giới hạn này áp dụng cho cả EPUB chọn trực tiếp và tài liệu được chuẩn bị bằng `prepareDocument`. [Chi tiết về tài nguyên EPUB](EPUB-ANTHOLOGY.md).

- **Chia chương tài liệu** nhận cấu hình và bộ đọc phù hợp với TXT, EPUB, PDF, DOCX và DOC khi có hỗ trợ. Dùng cùng giao diện xem trước và thông báo lỗi. Mỗi định dạng giữ cách lấy ranh giới phù hợp, như mục lục EPUB hoặc Heading của Word. Khi dò bằng văn bản, giữ vị trí nguồn để bảo toàn bố cục lúc nhập.
- Cùng tài liệu và cấu hình phải cho cùng số chương, tiêu đề và điểm cắt ở bước xem trước, nhập và xuất. Hành động thêm chương giữ riêng phần đối chiếu mốc. Regex tách tuyển tập vẫn dò mốc giữa các truyện theo [AnthologyImportDialog](../src/features/import-export/components/AnthologyImportDialog.tsx).
- Ưu tiên dùng chung ô cấu hình và trạng thái xem trước giữa nhập TXT và xuất ZIP. Sau đó chuyển nhập nhiều tệp, thư mục và thêm chương. Khi một thay đổi có thể dùng ở màn khác, ghi tên component, hàm đã dùng và màn gọi vào bảng trước khi kết thúc.

Đối chiếu mã ngày 16/11/2026. Tài liệu này ghi mã hiện có và hướng hợp nhất, phần refactor chưa được triển khai.
