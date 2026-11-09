# Private Novel
<<<<<<< HEAD
02/11/2026.

Chỉ mục: docs/README.md. UI gọn và nút về Phòng tối: docs/QUIET-UI.md. Chuẩn bị Android: mục Android trong docs/README.md.

## Online
https://thu-phong-private.pages.dev/ — Pages b56d1e87, index-CznOMLyy.js, source c9ea547. AI Worker e2e5a4ea. Schema0018, SHARED_STATE_ENABLED=1. Rollback Pages 1ed7a036, AI 710b3319.

Nhập lọc quảng cáo, giữ nguồn/sách cũ: docs/IMPORT-ADVERTISING-CLEANUP.md. Gemma26 cố định prompt/auto-resume: docs/GEMMA26-AND-AI-RESUME-2026-11-02.md.

Han-only repair giữ audio/cache/cursor; TTS retry0/1/2/4/8s, timeout25s, session15s; deploy01/11. docs/AI-HAN-REPAIR-2026-11-01.md.

Phòng tối: Album3view Chi tiết/Lưới gọn/Danh sách, nhớ máy; preview/mở rộng12/tìm/Đọc tiếp. Quản lý/Xong bật chọn. docs/ALBUM-PREVIEW-2026-11-02.md; docs/LIBRARY-MANAGEMENT.md.

Name EPUB/PDF/DOCX giữ iframe/patch, deploy01/11. docs/EPUB-LIVE-NAME-UPDATE-2026-11-01.md.

Cloud metadata1000/migration0018: 801records/ledger khớp trước-sau. docs/CLOUD-METADATA-COMPATIBILITY-2026-11-01.md.

## Reader, AI, Convert
URL /r/mã-số/vị-trí (mục lục từ1, bỏ chương ẩn); mã22 và /read cũ còn dùng.
Bảng AI: RAM/cache cùng facts theo request key; legacy unknown; tiến độ phần lá; Dừng đúng chương. Bỏ footer; nút chương≥48px; mục lục định vị.
Đổi Auto/Fixed/model giữ chương AI hoàn tất/prewarm; prompt/Names/source vẫn khớp. docs/AI-COMPLETED-CHAPTER-REUSE-2026-11-02.md.
Name: chung Album tác giả/gồm series; giữ legacy/xung đột, snapshot/add-only/capacity20k atomic. docs/ALBUM-NAMES-M0.md.
Convert OCI mTLS + local chọn tay; Bản gốc không nạp TXT. Có artifact, chưa deploy. docs/OCI-CONVERT.md.
AI≤2request: Auto/Fixed; Groq sau2.5; Auto chưa có phần hợp lệ thì không pinwarm. Providerhếtkey Auto đi tiếp, quota429 được giữ; key-model blocks0017. Gemma minimal/first90s, modelkhác45s, idle7/hard180. Lịch sửRAM từngrequest mở rộng dưới chương: model/thời gian/lỗi; reload/cache cũ có thểkhôngcó. docs/AI-REPAIR-AND-TIMELINE-2026-11-01.md.
Tiến độ theo đoạn đang đọc, prewarm chỉ cache; giữ bookmark có chứng cứ. AI Name TXT có source→AI map trong cache; legacy fallback.
Trau chuốt/Name: ≤4 theo lease; Trau chuốt chọn model, lọc/sửa/lưu nhóm Vietphrase; phần lỗi giữ Convert và tra từ. Name ẩn khóa đã có. Tô vùng chọn, nút ←/→ nhấp 2 dòng/3 đoạn. Deploy 09/11. docs/CONVERT-POLISH.md, docs/AI-NAME-DISCOVERY.md.
TTS CapCut mặc định, ≤3active; cookie mã hóa/cache riêng, Stop hủy, reload không autoplay. docs/CAPCUT-TTS-SETUP.md.

## Dữ liệu và dung lượng
React/Vite/Dexie + Pages/AIWorker/D1/R2; features/core/shared/workers. Local-first, chỉ nhập truyện được chọn. Album tác giả→Series→truyện→chương; không làm phẳng/gộp. Giữ bytes/SHA/atomicity/cancel, cloud-delete trước local-delete; D chỉ đọc; không tự tái nhập dữ liệu cũ.
TXT40MiB; EPUB256MiB/expanded512MiB/entry16MiB/derived128MiB. Tuyển tập2000, preview/batch atomic. Append đầy đủ/chỉ mới, xác nhận mốc; giữ ID/progress/CAS. TXT tiến độ theo byte, ETA; watchdog kiểm phản hồi sau30s im lặng. Convert120s.
TXT auto/BOM/fatal; giữ nguồn/codec/SHA và mốc thêm, không tách lại chương cũ. docs/TXT-AUTO-READING.md.
Cloud JSON decoded256MiB; original>64MiB dùng parts16MiB/resume/fullSHA; ledger9GB. Shared-files256MiB/3000 reservations. Backup source/dictionary kiểmSHA, packet≤16MiB; chưa portable lớn, không chứa prompt/AI/cursor nghe.
Sync CAS/delta/offline/tombstone/conflict gồm Names/profiles/reader/progress/Album/metadata/chapter edits/dictionaries. DBv4 source revision index-only;1000truyện reload0GET originals/0Blob reads. Sửa/xóa TXT soft-delete, restore cùngID; sharedCAS+ACK trước local, backupv3/cloudv2 remap. PWA offline hoàn toàn và Android thật chưa xác minh.

Audit/fix: docs/REGRESSION-AUDIT-2026-11-02.md. Tách2web riêng dữ liệu chưa triển khai.
=======
12/11/2026. Chỉ mục: `docs/README.md`; lịch sử chi tiết ở `docs/HANDOFF-LOG.md`.

## Online và triển khai
Pages: https://thu-phong-private.pages.dev/ — Pages production `591d1c98` (rollback `515c628c`); Convert Worker 4d446a93; AI Worker e2e5a4ea; schema0018, SHARED_STATE_ENABLED=1. Deploy 14/11 từ working tree có nhiều thay đổi staged/unstaged. Cloud-delete trước đó: `e0c166f4` phân loại `Content-Length: 0` là bodyless DELETE; production DELETE trả 200 và xóa đúng test `user uploaded rock` / `黑月何时嚎叫？ · 3 chương`. Lượt deploy mới kiểm tra HTTP route và asset fallback UI; các thay đổi ngoài phạm vi chưa được smoke riêng. Chi tiết thứ tự model: `private-novel/docs/AI-FALLBACK-ORDER-SETTINGS.md`; cloud-delete: `private-novel/docs/CLOUD-DELETE-400-HANDOFF.md`.

Auto-split EPUB spine item >128.000 ký tự, bỏ qua manifest asset phụ thiếu và preview EPUB trước nhập đã deploy Pages `4dccdc08`. Production smoke EPUB tổng hợp pass: preview báo 2 phần, nhập đủ 2 chương giữ spine path/thứ tự/source bytes, manifest asset phụ thiếu được bỏ qua; API ghi đều bị intercept, 0 cloud writes. Tệp EPUB người dùng trên D: chỉ parse trong bộ nhớ: 47/47 spine sections đọc được; không lưu/tải lên. EPUB regression 59/59, build và review độc lập pass. E2E chia chương pass Android layout nhưng Chromium desktop timeout ở `page.goto('/')`; full suite 49 file/85 test fail. Deploy theo chỉ đạo người dùng từ dirty working tree gồm thay đổi ngoài EPUB; chưa kiểm production mọi tính năng đó. Spine thiếu chương và duplicate manifest IDs vẫn bị từ chối. Chi tiết ở `private-novel/docs/EPUB-HTML-REPAIR.md`.

## Reader và dữ liệu
App local-first (React/Vite/Dexie + Pages/Workers/D1/R2). Phân cấp tác giả Album → series Album con → truyện → chương; không làm phẳng. Giữ bytes/SHA/validation/atomicity/cancel; cloud-delete ACK trước local-delete. Không tái nhập sách cũ. D: chỉ đọc. AI secret chỉ ở server; Convert chia tối đa 2 key song song theo lease hiện có; không thêm provider/billing. CapCut TTS qua gateway được chấp nhận.

Reader hiện giữ AI đã hoàn tất khi đổi cài đặt; thứ tự dự phòng của đủ model được sắp xếp trong Cài đặt → Dịch AI, lưu trên thiết bị và dùng cho tự động hạ model. UI theme-aware có tay nắm “Kéo”, vùng chạm 44px và vạch vị trí thả (Pages `591d1c98`; route/CSS production 200; local Edge 663×854 và kéo model hàng 1→4 pass trên IndexedDB tạm). Chưa kiểm thao tác trực tiếp production hoặc Android thật. Chi tiết: `docs/AI-FALLBACK-ORDER-SETTINGS.md`. Giới hạn retry/cooldown/Stop và lease xem `docs/AI-REPAIR-AND-TIMELINE-2026-11-01.md`. Trau chuốt/Name, phát hiện Name, Album và import tài liệu có hướng dẫn riêng trong `docs/`. Tối ưu Convert render bước đầu: render text thuần cho token không có Name Image, đã deploy; bỏ CSS thử nghiệm gây lệch vị trí đọc (`docs/READER-PERFORMANCE.md`). EPUB có thêm cache spine/Convert, reindex tuyến tính, tìm kiếm nhị phân node trong câu TTS và cập nhật token selection chỉ khi vùng chọn đổi. 2.000 từ + build pass; Pages `29c07660` (rollback `13aee3d4`), smoke asset HTTP 200/SHA khớp. Chưa đo frame-time thiết bị; chi tiết tại `docs/READER-PERFORMANCE.md`. Android thật, dữ liệu thật và chất lượng AI không suy ra từ mock/E2E.

## Convert/từ điển
Local convert dùng Web Worker; TXT trong DB chính là nguồn chuẩn. Packed cache mới áp dụng local Worker cho `vp` và `hanviet`, IndexedDB riêng `dsh-dictionary-cache`, key theo format/SHA/updatedAt; server không bật cache. Name dictionaries giữ Map. Chi tiết benchmark tổng hợp, tests và giới hạn: `docs/DICTIONARY-PACKED-CACHE.md`. Build và targeted/server tests pass; full suite còn nhiều test fail ngoài phạm vi; dev E2E timeout nhưng preview Chromium synthetic persistence test pass 1/1. Pages production deployed 11/11: `a51be252` on `master`; previous `85b93944` rollback target. Build + production synthetic persistence E2E pass. Full suite 45 failures remain, no Astra/Sol review, no real Vietphrase/Android test. Deployment includes other current working-tree code; details in `docs/DICTIONARY-PACKED-CACHE.md`.

## Quy tắc làm việc
Không reset/clean/commit/push tự động; diff đúng phạm vi. Không đổi deps/schema/provider/hạ tầng ngoài yêu cầu. Kiểm chứng phải phân biệt unit/build/runtime/E2E/deploy và thiết bị mô phỏng/Android thật.
>>>>>>> 6edf930 (Update current Private Novel code and docs)
