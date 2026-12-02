# Khảo sát Thư Phòng ngày 02/12/2026

Thư Phòng là ứng dụng đọc truyện tiếng Việt trên web, PWA và Android. Cùng một thư viện cục bộ phục vụ ba cách đọc một chương gồm bản gốc, bản Convert bằng từ điển và bản dịch AI. Người đọc có thể tiếp tục từ chương đã lưu, nghe sách và đồng bộ thư viện giữa các thiết bị. [Ứng dụng](../src/App.tsx) · [Trang đọc](../src/features/reader/components/Reader.tsx) · [Cấu hình Android](../capacitor.config.ts)

## Lần theo một cuốn sách

| Thao tác | Mã xử lý và dữ liệu |
| --- | --- |
| Nhập sách | TXT có bước nhận diện và chia chương. EPUB có luồng nhập riêng. PDF và DOCX được chuyển thành EPUB rồi đi qua luồng nhập EPUB. Khi xác nhận một lô, ứng dụng chuyển các sách sang trạng thái sẵn sàng trong cùng một giao dịch IndexedDB. [Nhập TXT](../src/features/import-export/services/importer.ts) · [Nhập EPUB](../src/features/import-export/services/epub-import.ts) · [Chuyển tài liệu](../src/features/import-export/services/document-convert.ts) · [Xác nhận lô](../src/features/import-export/services/commit-batch-imports.ts) |
| Tìm và đọc tiếp | Dexie quản lý sách, nguồn gốc, chương và tiến độ trong IndexedDB. Tủ sách lấy tối đa bốn truyện vừa đọc trong phạm vi hiện tại, đã có trên thiết bị và có tiến độ đọc. Thứ tự phụ thuộc vào lần cập nhật tiến độ. [Cơ sở dữ liệu](../src/core/db.ts) · [Kệ truyện vừa đọc](../src/features/library/services/recent-reads.ts) |
| Đọc hoặc nghe một chương | Reader dùng chung trạng thái chương cho hai bố cục web và app. Convert chạy qua bộ xử lý từ điển cục bộ. Bản dịch AI hoàn tất được lưu riêng theo chương và kiểm tra phiên bản cùng hàm băm của nguồn khi đọc lại. Từ điển phát âm thay văn bản gửi đi đọc và giữ nguyên chữ hiển thị. [Bố cục Reader](../src/features/reader/components/ReaderLayout.tsx) · [Worker từ điển](../src/workers/language.worker.ts) · [Kho bản dịch](../src/features/ai/services/ai-translation-store.ts) · [Phát âm](../src/features/tts/services/tts-dialogue.ts) |
| Đồng bộ sang thiết bị khác | Client trao đổi với API thư viện. D1 giữ thông tin sách và trạng thái tải, R2 lưu đối tượng sách và tệp gốc. Hai migration mới ghi nhận dung lượng thu hồi và bảo vệ bản đang được thay thế khi dọn lượt tải dở. [Client](../src/features/sync-cloud/services/cloud-client.ts) · [API](../server/cloud-library.ts) · [Migration 0029](../migrations/0029_cloud_storage_budget_reclaim.sql) · [Migration 0030](../migrations/0030_cloud_pending_gc.sql) |

## Những thay đổi so với `3b90e77`

- **Reader và Android.** Bố cục web và app có phần điều khiển riêng. Android có bảng tác vụ cho dịch AI và tải ngoại tuyến, cùng cầu nối `MediaSession` cho điều khiển phát từ hệ thống. Phiên bản native ghi trong mã là `0.5.1` (mã phiên bản `6`). [Chọn bố cục](../src/shared/surface/surface.ts) · [Bảng tác vụ](../src/features/ai/components/AndroidTaskActivity.tsx) · [MediaControlsPlugin](../android/app/src/main/java/vn/thuphong/reader/MediaControlsPlugin.java) · [Phiên bản native](../android/app/version.properties)
- **Dịch AI.** Người đọc có thể rà bản dịch theo đoạn, xem trước bản dịch lại rồi áp dụng hoặc hoàn tác. Kho bản dịch lưu cả mã băm nguồn để nhận biết chương đã thay đổi. [Rà bản dịch](../src/features/ai/services/ai-translation-qa.ts) · [Dịch lại từng đoạn](../src/features/ai/services/ai-segment-retranslate.ts) · [Lưu bản dịch](../src/features/ai/services/ai-translation-store.ts)
- **Kho chung.** Dịch vụ dọn các lượt tải ở trạng thái `pending` quá 24 giờ có giới hạn theo lượt và kiểm tra thế hệ của lượt ghi. Phần này liên quan trực tiếp đến việc tiếp tục tải sau gián đoạn và tính đúng dung lượng. [Dịch vụ dọn dẹp](../server/cloud-pending-gc.ts) · [Kiểm thử vòng đời tải dở](../tests/cloud-pending-gc.test.ts)

## Phạm vi xác minh

Các kết quả dưới đây áp dụng cho bản dựng từ mã nguồn Git trên Windows. Phiên bản đang phục vụ người đọc và lịch sử triển khai được ghi riêng trong [bàn giao vận hành](../../HANDOFF.md).

Bộ mã được lưu ở commit `48b75cc`, dựa trên `3b90e77`. Tệp nguồn, kiểm thử và nhật ký của Thư Phòng được đối chiếu với thư mục làm việc. Bản STV17 đã lưu ở commit gốc được giữ trong kho. [Lịch sử thay đổi mã nguồn](https://github.com/manhtoan123/DOCTAILIEU/compare/3b90e77...48b75cc)

| Kiểm tra | Kết quả trên Windows |
| --- | --- |
| Cài phụ thuộc và dựng web | `npm ci` và `npm run build` thành công. TypeScript kiểm tra cả frontend và server. Vite cảnh báo gói JavaScript chính vượt 500 kB sau khi thu gọn. [Lệnh build](../package.json) |
| Toàn bộ unit test | 3.014 đạt, 78 lỗi, 17 bỏ qua. Trong 283 tệp kiểm thử, 40 tệp báo lỗi. [Cấu hình Vitest](../vitest.config.ts) |
| Đối chiếu với `3b90e77` | Chạy lại 40 tệp báo lỗi trên commit gốc bằng cùng Node và cùng bộ phụ thuộc. Đối chiếu theo tên, 64 ca báo lỗi ở cả hai lượt. 14 ca chỉ báo lỗi ở lượt hiện tại gồm 7 về tiến độ đọc AI, 4 về Convert trên server, 2 về cập nhật D1 và 1 về thư viện cloud. [Tiến độ AI](../tests/ai-reading-progress-independent-review.test.ts) · [Convert](../tests/server-convert-probe.test.ts) · [D1](../tests/d1-delta.test.ts) · [Thư viện cloud](../tests/cloud-library.test.ts) |
| Kiểm thử riêng về backup và toàn vẹn dữ liệu | Vitest báo 7/7 đạt theo kỳ vọng đã khai báo. Trong đó, A1 dùng `it.fails` để ghi nhận giới hạn khôi phục bản backup portable lớn. [Bộ kiểm thử audit](../audit/2026-10-04.repro.test.ts) |
| Trình duyệt | 9/10 ca đạt trên Edge với hai cấu hình desktop và màn hình Pixel 7 mô phỏng. Các ca về kệ đọc gần đây và công cụ Reader đạt ở cả hai cấu hình. Ca cloud chưa cấu hình trên desktop hết thời gian khi tìm liên kết “← Tủ sách”, trước bước xác nhận số sách còn trên máy. API cloud dùng dữ liệu mô phỏng. [Kệ đọc](../e2e/recent-reads.spec.ts) · [Công cụ Reader](../e2e/sol-62-features.spec.ts) · [Đồng bộ](../e2e/cloud-sync.spec.ts) |

Chạy riêng ca desktop với tên truy cập thực tế “Về tủ truyện” cho kết quả đạt, gồm cả kiểm tra số request tải lên bằng 0 và sách vẫn còn trong IndexedDB. Tên liên kết là chỗ cần cập nhật trong bài kiểm thử. [Liên kết ở Reader web](../src/features/reader/components/ReaderWebChrome.tsx) · [Bài kiểm thử hiện tại](../e2e/cloud-sync.spec.ts)
