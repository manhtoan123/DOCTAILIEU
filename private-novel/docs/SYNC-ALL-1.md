# SYNC-ALL-1 — đồng bộ mọi chỉnh sửa

Phạm vi người dùng xác nhận 12/10/2026: Names riêng/chung, Name List Convert, kho prompt và lựa chọn/profile/config AI, reader display/TTS/options, vị trí đọc/nghe, Album/name/membership, title/author, nội dung chương và chia chương, từ điển nhập/thay/gỡ. Giữ local-first, chỉ truyện đã chọn; không tự nhập lại/chia lại truyện cũ. Kho prompt dùng endpoint cũ; overlay dùng /api/state; dictionary bytes immutable dùng /api/state-files/{sha256}. Không sync secrets/tokens/operational ACK/staging, audio hay AI result cache tạm.

Bản Android dùng cùng API và quy tắc đồng bộ. IndexedDB được lưu trong WebView của APK, còn khóa biên nhận dùng địa chỉ Kho chung giống bản web. Từ điển chuẩn đóng gói được nhận diện bằng SHA-256, kể cả khi manifest Kho chung đã sang phiên bản mới. [Bản Android](ANDROID-APK.md)

D1 delta99 mục/trang, per-record CAS, tombstones và ledger64MiB/60.000rows; JSON900KiB/mục. Conflict giữ bản local/shared, chọn trong Cài đặt → Đồng bộ chỉnh sửa; không last-write-wins âm thầm. Offline giữ chỉnh sửa. Mở/focus/online/localwrite và30s visible poll. Truyện chưa chọn không tự tải; catalog đọc metadata overlay. Progress chung phục hồi khi mở lại, không nhảy vị trí khi đang đọc. Cursor chỉ phục hồi phù hợp identity/revision và không tự phát âm thanh. Timestamp-only cùng vị trí không gây PUT/conflict; hai vị trí khác vẫn cần chọn.

Chapter patch giữ sourceHash/sourceRevision/baseSHA; cumulative group gồm mọi descendants, atomic split+count/charCount. Lựa chọn xung đột giữ các phần chia riêng ở hai bản. Legacy edit không biết anchor cần so sánh rõ, không giả là bản gốc. Editor giữ opening snapshot/draft khi remote sửa. Published snapshot và original bytes không sửa. Book-delete tombstone chặn latePUT; cloud ACK trước local-delete. Overlay chapter không có API xóa riêng; xóa truyện giữ policy hiện có.

Dictionary: whole-file checksum/size verified trước publish descriptor, stream80MiB không gom80MiB trong Worker; reservation pending/ready đều tính256MiB/3000hashes, không DELETE/REPLACE quota bypass. Client giữ captured bytes để upload đúng phiên bản. RAW/AI chỉ đồng bộ manifest; Convert hoặc nút tải chủ động mới GET bytes. Stock files không tự upload; Names-only editor không tải VP; common patches áp lên actual verified Names và không tải lại base mỗi lần mở Convert.

## M0 và bằng chứng
- Hai browser layout:100Name+book=101records/10.018bytes, capture+SHA11–15ms;1000Name+book=1001records/100.918bytes,47–123ms.128k UTF16 escaping fixture256.467bytes <900KiB. Đây là đo browser trên Windows, không phải Android thật/RAM/4G thật.
- Stock manifest read-only7files/53.451.768bytes. Known R2 caps9.000.000.000+268.435.456+53.451.768=9.321.887.224bytes; không thay paid tier. Đây là budget của app, không cam kết toàn account còn dung lượng.
- Backend Sol/high native27 + actualworkerdD1/R2 local9 đạt, gồm checksum/80MiB/concurrent/cancellation/quota/CAS/source/delete/catalog. Client Sol/high31 realDexie regressions đạt. Root full/build/E2E logs sync-all-* trong .dsh-tmp; deployment status ở HANDOFF.md.
- E2E phạm vi44cases đạt qua run/rerun đúng ca; stale tests cập nhật RAW mặc định, route-preserving reload và prompt chỉ lượt sau.18 race repeats đạt (stale editor/offline conflict/recursive splits). Không giảm invariant. Fail logs giữ.
- Migration0010: parenthesized CASE-END để tương thích parser D1 remote; LF được giữ bằng .gitattributes riêng file. Lần fail rollback xác nhận không có shared_state objects; retry14commands đạt, kiểm remote3tables/8triggers/revision0 và migrationACK1 trước enable. Không upgrade Wrangler/deps.

Giới hạn: chưa Android thiết bị thật/4G; gateway TTS vẫn có độ trễ. Không thêm provider, shared audio/translation cache hoặc auto tải truyện. D: read-only. Reviewer chỉ phạm vi được giao, không audit toàn sản phẩm.

## Mở rộng 22/11/2026 — Tập Name, Thứ tự model AI dự phòng, Vietphrase ưu tiên và Prompt công cụ

- Mở rộng `/api/state` (`shared-state-schema.ts`, `shared-state-local.ts`, `shared-state-sync.ts`, `SharedSyncPanel.tsx`) thêm 5 loại bản ghi phạm vi toàn cục (`scope=''`), dùng chung bảng `shared_state` hiện có mà không cần migration D1:
  - `name-pack` (`key=pack.id`): đồng bộ từng Tập Name trong `name-packs:v1` độc lập theo ID (hai máy tạo hai Tập Name khác nhau sẽ tự gộp mà không gây xung đột; `recordHash` bỏ `updatedAt` khi so nội dung `{id, title, content}`).
  - `ai-fallback` (`key=''`): đồng bộ thứ tự kéo thả và danh sách model bật/tắt (`ai-fallback-settings`).
  - `local-vietphrase` (`key=''`): đồng bộ nghĩa Vietphrase ưu tiên (`local-vietphrase-overrides`), tự sinh `revision` mới trên máy nhận để Convert Worker cập nhật ngay.
  - `convert-name-ai-keys` (`key=''`): đồng bộ danh sách khóa Name chung 2 được đánh dấu dùng cho Dịch AI (`convert-name-list:ai-keys`).
  - `ai-tool-settings` (`key` thuộc `name-discovery-prompt`, `convert-polish-prompt`, `convert-polish-options`): đồng bộ prompt Tìm Name và prompt/tùy chọn Trau chuốt Convert; giao diện cài đặt tự cập nhật khi chưa sửa bản nháp.
- Kiểm chứng: unit client + SQLite D1 + feature (112/112 đạt), build (`index-CzO_dEGP.js`), E2E `names-settings.spec.ts` 16/16 đạt trên Edge desktop và Android mô phỏng, deploy Pages `fef295ee` (rollback `0fcc97d6`), SHA-256 HTML/JS/CSS khớp bản build, smoke production 2/2 cô lập cloud.

## Cải thiện đồng bộ mốc đọc tiếp — 25/11/2026

- **Kéo mốc trước khi mở sách (`syncBookSharedState`):** Khi mở truyện lần đầu từ Kho chung (`downloadCloudBook`) hoặc mở sách/Thông tin truyện ở chế độ Đọc tiếp, `App.tsx` kéo trước delta riêng của `bookId` (`GET /api/state?book=<id>&after=<cursor>`, timeout 2,5–5 giây, không chạm `changeCursor` toàn cục, bỏ qua ngay khi offline) để không mở nhầm chương 1 rồi ghi đè mốc từ thiết bị khác.
- **Không đóng dấu `updatedAt` giả khi khôi phục vị trí cũ:** `Reader.tsx` chỉ ghi `db.progress` khi thực sự đổi chương, đổi chế độ, nâng cấp bản legacy hoặc cuộn sang đoạn khác; đồng thời kẹp chỉ số đoạn cho chế độ không phải AI để bản Convert đã trau chuốt không trượt kiểm tra biên.
- **Tự động hội tụ mốc đọc thực (`reading: true`) cho cả RAW/Convert và AI:** `chooseReadingProgress` gộp mọi mốc đọc thực tế theo `updatedAt` mới nhất (giữ nguyên conflict thủ công cho bản legacy chưa có `reading: true`, tombstone `null`, trùng `updatedAt` khác vị trí, sai revision hoặc chương bị ẩn) và tự giải quyết các xung đột `progress` đã kẹt từ trước trong `replica.conflicts`.
- **Đẩy mốc bằng `keepalive` khi ẩn tab/rời trang (`flushBookProgress`):** Gửi `PUT /api/state` với `keepalive: true` (kèm xử lý CAS 409 một lượt) khi rời Reader, `visibilitychange` sang ẩn hoặc `pagehide` mà không quét toàn thư viện trong nền.
- **Thông báo mốc mới trong Reader đang mở:** Lắng nghe `shared-state-applied` cho `kind='progress'`, không tự nhảy trang, hiện thanh **Mốc đọc mới từ thiết bị khác · Chuyển đến / Giữ trang này** và chặn `save()` thụ động ghi đè ngược mốc mới hơn.
- **Nguồn tham khảo:** [MDN Fetch `keepalive`](https://developer.mozilla.org/en-US/docs/Web/API/RequestInit#keepalive), [MDN `visibilitychange` & `pagehide`](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event) cho cơ chế flush khi ẩn/rời trang; bài học đồng bộ mốc theo timestamp/lùi vị trí từ [KOReader KOSync](https://github.com/koreader/koreader). Không thêm dependency hay migration D1.
- **Kiểm chứng & triển khai:** Unit trọng tâm 9 file / 181 test đạt (gồm `ai-reading-progress`, `reading-bookmark-review`, `shared-state-*`), build `VITE_TTS_GATEWAY=capcut-v2` đạt (`index-CBy0xv4t.js`), E2E `e2e/ai-reading-progress.spec.ts` đạt 14/14 (`chromium` + `android-layout`) và `--repeat-each=3` 6/6 cho ca mở sách/prompt. Deploy Pages `195e07bd` (rollback `8ccfeead`), HTML/JS production khớp SHA-256; smoke production 2/2 (Edge desktop + Pixel 7 mô phỏng, API cô lập). **Giới hạn:** chưa xác minh trên Android vật lý/4G; APK Android cần build/sync lại để nhận bản client mới.
