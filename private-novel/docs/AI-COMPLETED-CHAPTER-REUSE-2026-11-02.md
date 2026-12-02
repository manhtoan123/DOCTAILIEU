# Giữ chương AI hoàn tất khi đổi model — 02/11/2026

## Hành vi

- Đổi Auto/Fixed hoặc model ưu tiên/cố định không yêu cầu dịch lại chương đã hoàn tất, gồm chương đã prewarm. Giữ nguyên chữ, model thực gọi, execution, text map và thông tin chia phần của kết quả cũ.
- Chương chưa có bản hoàn tất dùng lựa chọn mới. Công việc hiện tại vẫn theo snapshot Reader đã có; không đổi model giữa những phần của một công việc đang chạy.
- Dùng lại chỉ khi book/chapter/source text/revision, prompt, Names liên quan, nhiệt độ và các tùy chọn ngoài model vẫn khớp. Không áp dụng chính sách này cho hybrid/continuation hoặc cache từng phần.
- Không sửa bản dịch cũ hay chép nó thành kết quả mới mang tên model vừa chọn. Đọc lại chính bản hoàn tất cũ; UI vẫn ghi model đã dịch.

## Cách làm và nguồn tham khảo

Tham khảo [TanStack Query — Query Keys](https://tanstack.com/query/latest/docs/framework/react/guides/query-keys): identity phải giữ các biến ảnh hưởng nội dung. Áp dụng bằng một đường đọc **whole completed cache** riêng cho Reader, không đổi key của request đang chạy hoặc cache từng phần. Không thêm dependency.

`readCompletedAiReadingCache` tái tạo các key model/mode hữu hạn từ allowlist, gồm fallback hiện tại/rỗng/không khai báo/danh sách khuyến nghị cũ, đối chiếu digest và xác thực kết quả theo cấu hình cũ; vì vậy cache đã có không cần migration. Các guard book ready/ownership/chapter visible/revision/text và transaction/cancellation giữ nguyên. `readAiReadingCache` thông thường và read/write part vẫn dùng identity chính xác.

RAM giữ thêm tối đa hai bản hoàn tất (chương hiện tại/chương sau) qua `retain()` khi đổi lựa chọn, kể cả trường hợp ghi cache tùy chọn thất bại. `clear()` xóa bộ nhớ này. EPUB/PDF/DOCX vẫn giải mã JSON đủ các node trước khi nhận cache; không đổi iframe, TTS, cursor, provider, key lease hay fan-out.

## Kiểm tra và giới hạn

- Build cuối TypeScript client/server + Vite exit0; log `.dsh-tmp/ai-completed-reuse-build-final.log`, bundle `index-Dr0dmb_b.js`.
- Không viết/chạy test theo yêu cầu người dùng; chưa xác minh thao tác thật trên Android, AI upstream hoặc nghe sách. Không gửi nội dung truyện để thử.
- Cache vẫn hữu hạn 100 record/32MiB dùng chung whole/parts. Bản đã bị eviction/xóa cache hoặc chưa ghi thành công không được bảo đảm sau reload. RAM chỉ giữ hai bản trong phiên Reader.
- Cache lịch sử dùng danh sách fallback tùy biến không còn biết cấu hình có thể không khớp; không đoán cấu hình từ digest. Reader hiện dùng fallbackModels rỗng và chế độ Auto/Fixed riêng.
- Review độc lập read-only cuối đã đạt; sửa hai finding về cache fallback lịch sử và metadata chia phần trong RAM. Reviewer không chạy test/runtime.
- Pages `07f7b4e5`, asset `index-Dr0dmb_b.js` đã deploy exit0. AI Worker/D1/schema không đổi. Log `.dsh-tmp/ai-completed-reuse-deploy.log`; rollback Pages `ca9b96e6`.
- GET `/`, `/r/10001/1500` và asset đều HTTP200, HTML khớp bundle mới; `.dsh-tmp/ai-completed-reuse-release.json`. Chỉ xác minh phát hành, không thay thế kiểm tra tương tác/cache/AI/TTS thật.

---

## Nâng cấp lưu trữ bền vững bản dịch AI — 26/11/2026

### Hành vi và kiến trúc dữ liệu

- **Kho IndexedDB bền vững riêng `thu-phong-ai-translations-v1`** ([`ai-translation-store.ts`](../src/features/ai/services/ai-translation-store.ts)):
  - Object store `translations`, khóa chính `key = "${bookId}:${chapterId}"` cùng index `bookId`, `savedAt`; lưu `{ version: 1, key, bookId, chapterId, format: 'txt' | 'epub', revision, sourceSha256, model, savedAt, bytes, response }`.
  - **Không giới hạn LRU** 100 bản ghi / 32 MiB của `db.settings` (chỉ giữ trần an toàn `MAX_DURABLE_RESPONSE_BYTES = 2 MiB` mỗi chương), tách biệt hoàn toàn với `thu-phong-v1` và `thu-phong-offline-v1`.
  - Mở transaction `'readwrite'` với `{ durability: 'strict' }` (tự fallback nếu runtime ném `TypeError`), hỗ trợ `flushPendingWrites()`, tự thử lại 1 lần khi `InvalidStateError` (kết nối đóng), và phát sự kiện lỗi `subscribeAiPersistError` (`QuotaExceededError` / `storage_error`) để `Reader.tsx` cảnh báo toast thay vì nuốt lỗi im lặng.
- **Định danh tái sử dụng bất biến theo nguồn** ([`ai-completed-reuse.ts`](../src/features/ai/services/ai-completed-reuse.ts)):
  - `completedAiIdentity(source)` chỉ phụ thuộc `[source.bookId, source.id, source.revision, source.text]`; `AiCompletedMemory` giữ tối đa 32 chương trong RAM.
  - Đổi Model, đổi Prompt, chỉnh `temperature`/`addressingRules`, hoặc thêm/sửa Name không làm mất hay tự dịch lại các chương đã hoàn tất (**0 request AI thừa**). Chỉ bấm **↻ Dịch lại** (`bypassCache: true`) hoặc thay đổi `revision`/`text` nguồn mới gọi dịch lại; nếu lượt dịch lại bị lỗi hoặc hủy, bản dịch bền vững cũ vẫn được giữ nguyên.
- **Bảo vệ pha commit IDB & chế độ đọc AI** ([`ai-job.ts`](../src/features/ai/services/ai-job.ts), [`ai-reading.ts`](../src/features/ai/services/ai-reading.ts), [`epub-ai.ts`](../src/features/import-export/services/epub-ai.ts), [`background-ai-manager.ts`](../src/features/ai/services/background-ai-manager.ts), [`Reader.tsx`](../src/features/reader/components/Reader.tsx), [`AiPanel.tsx`](../src/features/ai/components/AiPanel.tsx)):
  - Khi phản hồi AI đã hoàn tất hợp lệ và bắt đầu commit xuống IndexedDB, `AiChapterJob.beginCommit()` + cờ `committing` bảo vệ transaction khỏi hủy bởi `budget.deadline` hay `cancelPendingExcept(..., maxCompleted = 32)` lúc thoát Reader hoặc đổi chương.
  - `Reader.tsx` dùng `cancelPendingExcept` (thay `retain`), `flushAiModeProgress` (không tự abort ghi `mode: 'ai'` khi unmount), khóa race với `defaultMode` qua `resumedReading`, `AiPanel.choose` truyền `defer = (current.content === 'complete')`, và `backgroundAiManager.shouldOpenInAiMode()` nhận cả `phase === 'done'` cho tới khi người dùng chuyển sang `Bản gốc`/`Convert`.
- **Tương thích ngược, di trú & dọn dẹp** ([`ai-reading-cache.ts`](../src/features/ai/services/ai-reading-cache.ts), [`offline-preload-store.ts`](../src/features/ai/services/offline-preload-store.ts), [`book-removal.ts`](../src/features/library/services/book-removal.ts), [`App.tsx`](../src/App.tsx)):
  - `readCompletedAiReadingCache` đọc theo thứ tự `thu-phong-ai-translations-v1` (`inspectChapter`) → `thu-phong-offline-v1` → `ai-reading-cache:v1:*` (kèm tự promote sang kho bền vững); `writeCompletedAiTranslation` ghi bền vững chính rồi mirror best-effort sang cache cũ và offline preload.
  - `App.tsx` gọi `navigator.storage?.persist?.()` trên mọi môi trường và chạy `migrateLegacyAiReadingCacheOnce()` một lần sau khi mount; `OfflinePreloadStore.open(3000)` không cache lỗi `undefined`; `removeBookWithLocalData` + `clearBookAiReadingCache` xóa sạch dữ liệu truyện ở mọi kho.

### Nguồn tham khảo

- [MDN — `IDBDatabase.transaction()` (`durability: 'strict'`)](https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction) và [MDN — `StorageManager.persist()`](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist). Không thêm dependency hay hạ tầng cloud mới.

### Kiểm chứng và giới hạn (26/11/2026)

- **Unit trọng tâm (12/12 file, 123/123 ca đạt, exit 0):** `ai-translation-store.test.ts` (8/8, giữ >120 chương qua mở lại DB, cảnh báo `QuotaExceededError`), `ai-reading-cache.test.ts`, `ai-reading-cache-review.test.ts`, `ai-retranslate.test.ts`, `ai-buffer-tier.test.ts`, `ai-cache-session-review.test.ts`, `ai-job.test.ts`, `background-ai-manager.test.ts`, `offline-preload.test.ts`, `ai-reading-progress.test.ts`, `epub-ai.test.ts`, `book-delete-guard.test.ts` (`.dsh-tmp/ai-durable/unit-focused-2.log`).
- **Full `npm.cmd test`:** `222 passed | 43 failed (265 files)`, `2941 passed | 76 failed | 17 skipped (3034 tests)`, exit 1 (`.dsh-tmp/ai-durable/unit-full.log`); toàn bộ 43 file lỗi đều là lỗi nền có sẵn trên nhánh `HEAD` (`3b90e77`).
- **Build & E2E (`chromium` + `android-layout`):** `npm.cmd run build` (`VITE_TTS_GATEWAY=capcut-v2`) exit 0 (`index-DYqddj8e.js`); 10 spec E2E đạt `46/46` (`.dsh-tmp/ai-durable/e2e-suite.log`), `ai-txt-name.spec.ts` ca sửa Name đạt `2/2` (`.dsh-tmp/ai-durable/e2e-name.log`), `--repeat-each=3` cho `ai-persistent-cache.spec.ts` + `background-ai-continue.spec.ts` đạt `48/48` (`.dsh-tmp/ai-durable/e2e-repeat.log`). Lưu ý: cập nhật kỳ vọng 2 ca E2E sửa Name sang chính sách mới giữ bản dịch cũ với 0 request AI thừa.
- **Production Web & Android OTA:** Deploy Pages `54385c81` (rollback `cb7627fb`), live `index.html` và `index-DYqddj8e.js` HTTP 200 khớp SHA-256 (`b0c8268d...`); xuất bản OTA `v0.3.4` (`0.3.4-20261126`, `2.004.848` byte, SHA-256 `d79809c5...`) và xác minh live `/api/app/update` + `HEAD` HTTP 200. Smoke production cô lập cloud (`.dsh-tmp/ai-durable/smoke-prod.mjs`, chặn toàn bộ `/api/**` ngoài mock `/api/ai/translate`) đạt cả desktop `1280×800` và Pixel 7 `412×915` (0 request AI thừa khi thoát Reader, reload, đổi Model/Prompt/Name, promote chương legacy; `aiCallsTotal=2` chỉ tăng khi bấm **↻ Dịch lại**; 3 theme `Trắng`/`Giấy`/`Tối` không tràn ngang).
- **Giới hạn:** Chưa kiểm trực tiếp cập nhật OTA và đóng/mở lạnh trên điện thoại Android vật lý; không gọi AI upstream thật hay chạm dữ liệu người dùng thật.
