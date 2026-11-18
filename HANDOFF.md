# Private Novel

15/11/2026. [Chỉ mục](private-novel/docs/README.md) · [Quy tắc](AGENTS.md) · [Nhật ký](HANDOFF-LOG.md).

## Audit working tree

Checkout này ở detached HEAD b84f718. Git không có mục unmerged và không còn marker xung đột trong source, test, server hay public đã rà. Working tree vẫn có thay đổi và tệp chưa theo dõi. Không coi đây là trạng thái sạch.

Diff có trước Đợt 2 gồm 48 tệp: 41 khớp cách chọn phía 6edf930 ở mọi block, 6 chỉ bỏ dòng marker, HANDOFF-LOG bỏ marker và có thêm một entry Đợt 2. Chọn phía 6edf930 thay đổi hành vi xóa batch, nhập EPUB, AI, Names và đồng bộ. Kết quả kiểm ban đầu nằm trong private-novel/.dsh-tmp/audit-stage3/.

Đã sửa bốn lỗi từ audit: giữ ranh giới node cho EPUB đã lưu, loại CSS liên kết lặp, kiểm revision metadata khi ghi tombstone và chờ các worker xóa đang chạy kể cả lúc đọc phục hồi lỗi. Review độc lập đạt trong phạm vi. Build đạt, 71/71 test trọng tâm đạt, native HTTP dùng D1/R2 cô lập. Edge trên bản build xác nhận nhập/đọc hai phần EPUB và giữ SHA gốc, đồng thời xác nhận xóa lô giả lập lỗi một phần rồi retry. E2E EPUB trên build: 2 ca tổng hợp đạt, 1 ca sách thật chủ động bỏ qua. Fixture dùng IndexedDB trực tiếp với playwright.epub-preview.config.ts. Unit đầy đủ: 2.804 đạt, 42 lỗi, 7 bỏ qua. Đã phát hành phần audit trên bản dựng riêng nền master 734de47: Pages d6800f17, rollback e5ec48c7. Domain chính khớp 11/11 tệp, smoke offline production 1/1 với API giả lập. Không commit/push. Log kiểm tại private-novel/.dsh-tmp/audit-remediation/.

## Bản phát hành và tính năng

- [Hạn mức D1](private-novel/docs/AI-LOG-M0.md#kiểm-trước-phát-hành-d1-ngày-18112026). Tối ưu catalog và nhật ký AI đã kiểm cục bộ. Baseline 0a4a83f có xung đột, chưa xác nhận chênh lệch test rỗng. Chờ lệnh deploy.
- Kho chung Pages b14155e3: tải danh mục nền, cache công khai và báo lỗi đồng bộ theo truyện. Rollback d6800f17. [Chi tiết](private-novel/docs/CLOUD-SYNC-RECOVERY.md).

Mốc phát hành ghi ở checkout này: Pages 591d1c98 (rollback 515c628c), Convert Worker 4d446a93, AI Worker e2e5a4ea, schema 0018, SHARED_STATE_ENABLED=1. Đây là mốc cũ theo checkout. Xem [báo cáo đối chiếu frontend 15/11](https://github.com/manhtoan123/DOCTAILIEU/blob/734de47/private-novel/docs/WEB-CODE-CHANGELOG-AI-CHECK-2026-11-14.md) cho Pages e5ec48c7 từ master, khác checkout này.

- [Thứ tự model AI](private-novel/docs/AI-FALLBACK-ORDER-SETTINGS.md): bật/tắt, kéo và áp dụng dãy Hydrogen cho Reader tự động. Pages 9ce723de, AI Worker 960a7aa3. [Giới hạn retry và lease](private-novel/docs/AI-REPAIR-AND-TIMELINE-2026-11-01.md).
- [EPUB](private-novel/docs/EPUB-HTML-REPAIR.md): chia spine item dài, preview trước nhập, giữ bytes nguồn, tăng convert cache 16 MiB và bridge timeout 10s. [Hiệu năng Reader](private-novel/docs/READER-PERFORMANCE.md).
- [Mặc định mở chương]: cấu hình `defaultMode: 'raw' | 'convert'` (mặc định 'raw' bảo toàn tương thích ngược); đổi trong Cài đặt → Giao diện và Reader → Cài đặt hiển thị (⚙). Pages d0245b15/7a0a871a.
- [Tuyển tập EPUB](private-novel/docs/EPUB-ANTHOLOGY.md): nhập các truyện theo mục lục vào Album, giữ ranh giới vị trí và nguồn.
- EPUB nhập và đồng bộ file gốc ZIP 32 bit dưới 4 GiB; D1 0019 và Pages 8f7d2320. Đọc metadata tệp 1,03 GiB đạt; chưa đồng bộ toàn tệp thật. [Chi tiết](private-novel/docs/EPUB-ANTHOLOGY.md).
- [Convert](private-novel/docs/DICTIONARY-PACKED-CACHE.md): Worker cục bộ và packed cache. [Lưu nghĩa Vietphrase lên đầu](private-novel/docs/NAME-STV-2.md#nghĩa-vietphrase-ưu-tiên) trên Pages 381cf948.
- [Kho Name]: hợp nhất ô sửa nhiều dòng mở sẵn (NameBatchEditor) cho Name riêng và Name chung 2, tối ưu di động. Name riêng phân chia theo Album như cũ (saveScopedBookNames/readNameScope), nạp từ Names2 khi rỗng, gộp 3 thao tác Nhập file/Lưu nhiều dòng/Xuất bản nháp. Pages 1585d23b. [Chi tiết](private-novel/docs/LIBRARY-ACTION-REUSE.md).
- Dịch tạm dùng chung khung chương TXT và popup Reader. Lưu mặc định vào Name tạm, chọn rõ để lưu Album hoặc Name chung 2. Pages af8b5e7b. [Chi tiết](private-novel/docs/TEMPORARY-TRANSLATION.md).

## Ràng buộc

Local-first, giữ tác giả Album → series Album con → truyện → chương. Bảo toàn bytes, SHA, atomicity và hủy. Cloud ACK đi trước dọn local, không tự nhập lại truyện cũ. Không chạm D:, không reset/clean hay tự commit/push. AI secret chỉ ở server, tối đa hai key cho phần khác nhau theo lease có sẵn, TTS dùng gateway đã duyệt.
