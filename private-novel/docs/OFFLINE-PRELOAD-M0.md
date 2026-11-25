# Tải trước offline hàng loạt (AI & Audio TTS) — M0 · 25/11/2026

## Mục tiêu & phạm vi

- Cho phép người dùng **chọn mô hình AI trước khi tải** và tải trước tối đa **100 chương** tính từ chương đang đọc (hoặc chương đầu tiên) về bộ nhớ thiết bị để đọc/nghe khi mất mạng.
- **Hai giai đoạn tuần tự rõ ràng:**
  1. **Giai đoạn 1 — Dịch toàn bộ các chương đã chọn** bằng đúng model đã chọn (`modelMode: 'fixed'`), giữ nguyên trần tối đa 2 key đồng thời cho chia phần trong 1 chương (qua lease/cooldown hiện hành, không dịch song song nhiều chương).
  2. **Giai đoạn 2 — Tải Audio TTS theo sau** (chỉ chạy sau khi toàn bộ Giai đoạn 1 hoàn tất, khi người dùng bật tùy chọn **Tải kèm Audio TTS**), dùng đúng gateway TikTok/CapCut đã duyệt, tối đa 3 request đồng thời, tách câu khớp với trình phát (`sentences(text, true)` + `ttsPauseText`).
- **Sửa Name khi đang đọc bản AI offline:**
  - Người dùng vẫn thêm/sửa/xóa Name bình thường trên bản AI (nhấn đúp đoạn TXT → `AiNameSource` hoặc mở bảng Name riêng) — lưu ngay vào IndexedDB cục bộ và tự đồng bộ qua `/api/state` khi có mạng lại.
  - Sửa Name **không làm mất hoặc vô hiệu hóa** các chương AI và audio đã tải trước; bản tải trước vẫn đọc/nghe được bình thường cho tới khi người dùng chủ động bấm **↻ Dịch lại** (khi có mạng) hoặc xóa gói tải trước.

## Kiến trúc lưu trữ & bất biến

- Dùng IndexedDB riêng **`thu-phong-offline-v1`** (không đổi schema/version `thu-phong-v1`, không đồng bộ lên D1/R2, không nằm trong backup snapshot, không đẩy trôi cache tạm 100 mục `ai-reading-cache` hay cache tạm 32 MiB/24h `thu-phong-audio-v1`).
- Hai bảng cục bộ:
  - `chapters` (`key = bookId:chapterId`): lưu bản dịch AI hoàn tất (`finishReason === 'STOP'`, `validCompletedAi`), kèm `revision`, `sourceSha256`, `model`, `promptDigest`, `namesDigest`, `bytes`. Khi đọc luôn đối chiếu lại `book.status === 'ready'`, chương không bị ẩn, khớp `revision` và SHA-256 văn bản nguồn.
  - `audio` (`key = bookId:chapterId:cacheKey`, index `bookId`, `chapterKey`, `cacheKey`): lưu MP3 đã kiểm header + SHA-256 theo đúng khóa `ttsAudioCacheKey(endpoint:serverId:resource, ttsPauseText(text))`.
- Xử lý dung lượng & hủy:
  - Dùng `navigator.storage.estimate()` để hiển thị/cảnh báo khi dung lượng thấp; bắt `QuotaExceededError` dừng gọn và giữ nguyên toàn bộ chương/audio đã lưu xong.
  - Mọi thao tác đang chạy (dịch AI, chờ retry, tải audio) gắn `AbortController` để bấm **Dừng tải** hủy ngay lập tức.
  - Khi xóa truyện (`removeBookWithLocalData`), tự động dọn toàn bộ dữ liệu trong `thu-phong-offline-v1` của truyện đó; người dùng cũng có nút **Xóa audio** hoặc **Xóa tất cả tải trước** theo từng truyện.

## Nguồn tham khảo

- [MDN StorageManager.estimate() & Quota / Eviction](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/estimate): ước lượng dung lượng, xử lý `QuotaExceededError` và khuyến nghị `navigator.storage.persist()`.
- Bài học từ hàng đợi tải chương của [LNReader](https://github.com/lnreader/lnreader) và [QuickNovel](https://github.com/LagradOst/QuickNovel): tránh hàng đợi kẹt hoặc nút hủy không dừng được request đang bay bằng `AbortController` xuyên suốt từ UI tới `fetch` và bộ đếm thử lại. Không thêm dependency, provider hay migration D1.

## Kế hoạch kiểm chứng & kết quả nghiệm thu (25/11/2026)

- **Triển khai chính:**
  - Store IndexedDB riêng `thu-phong-offline-v1`: [offline-preload-store.ts](../src/features/ai/services/offline-preload-store.ts).
  - Hàng đợi 2 giai đoạn tuần tự (tối đa 100 chương, model cố định, Audio tối đa 3 luồng chỉ chạy sau khi xong hết AI): [offline-preload-runner.ts](../src/features/ai/services/offline-preload-runner.ts).
  - UI trong Thông tin truyện (cả TXT & EPUB) và lối tắt/trạng thái trong bảng Dịch AI của Reader: [OfflinePreloadPanel.tsx](../src/features/ai/components/OfflinePreloadPanel.tsx), [StoryDetail.tsx](../src/features/library/components/StoryDetail.tsx), [AiPanel.tsx](../src/features/ai/components/AiPanel.tsx), [Reader.tsx](../src/features/reader/components/Reader.tsx).
  - Tích hợp đọc/nghe/dọn dữ liệu: [ai-reading-cache.ts](../src/features/ai/services/ai-reading-cache.ts) (ưu tiên giữ bản AI tải trước khi sửa Name offline; `↻ Dịch lại` online làm mới bản offline), [tts.ts](../src/features/tts/services/tts.ts) (`TikTokPlayer` đọc từ `thu-phong-offline-v1` trước cache tạm), [book-removal.ts](../src/features/library/services/book-removal.ts) (xóa dữ liệu offline khi xóa truyện).
- **Kiểm chứng:**
  - Unit (`tests/offline-preload.test.ts`): **9/9 đạt** (SHA-256 & source guard, sửa Name offline không mất bản AI tải trước, `↻ Dịch lại` cập nhật lại offline, MP3 header/SHA & `invalidateAudio`, `QuotaExceededError`, thứ tự nghiêm ngặt toàn bộ AI trước request TTS đầu tiên, `includeAudio=false` = 0 TTS, giới hạn ≤3 luồng audio, dừng giữa chừng giữ phần xong, giới hạn 100 chương, EPUB round-trip, `TikTokPlayer` phát offline 0 request). Các bộ liên quan (`ai-reading-cache.test.ts` 29/29, `ai-reading-cache-review.test.ts` 8/8, `tts-audio-cache.test.ts` 6/6, `ai-reading-progress.test.ts` 23/23) đều đạt. Full `npm.cmd test`: 2.926 đạt / 63 lỗi có sẵn từ dirty tree cũ (không có hồi quy mới).
  - Build (`VITE_TTS_GATEWAY=capcut-v2 npm.cmd run build`): đạt (`dist/assets/index-CaR0shG2.js`).
  - E2E (`e2e/offline-preload.spec.ts`): `chromium` **2/2**, `android-layout` **2/2**, `--repeat-each=3` cho ca dừng tải **3/3**; xác minh chọn model → dịch hết AI rồi mới tải Audio → ngắt mạng đọc/nghe/sửa Name offline → có mạng đồng bộ Name qua `/api/state` → xóa audio/xóa tất cả, 3 theme Trắng/Giấy/Tối và không tràn ngang.
  - Deploy Cloudflare Pages: **`498b34c0`** (`https://498b34c0.thu-phong-private.pages.dev`, rollback `1040ea08`). Canonical `https://thu-phong-private.pages.dev/` HTTP 200, `index-CaR0shG2.js` khớp SHA-256 (`9d5c76a2...548a1`).
  - Smoke production cô lập cloud (`.dsh-tmp/offline-preload/smoke-prod.mjs`): **2/2 đạt** trên Edge desktop (`1280×800`, overflow `0px`) và Pixel 7 mô phỏng (`overflow=0px`).
- **Giới hạn thực tế:**
  - Upstream AI (`/api/ai/translate`), TTS (`/api/tts`) và `/api/state` trong E2E và smoke production dùng mock cô lập cloud; chưa chạy tải thật 100 chương dài lên upstream Google/Groq/CapCut thật (tốc độ và dung lượng phụ thuộc quota model/phiên CapCut và hạn mức trình duyệt).
  - Mobile mới xác minh bằng Android/Pixel 7 mô phỏng trên Chromium/Edge, chưa kiểm trên máy Android thật. Đã xuất bản bản cập nhật nhanh Android OTA **`0.2.1-20261125`** (`v0.2.1`, `1.969.692` byte, SHA-256 `2a166406...4ff1df`) lên R2 để app Android `v0.2.0` (`versionCode=2`) tự cập nhật trong app mà không cần cài lại APK; chưa kiểm trực tiếp lượt áp dụng OTA này trên thiết bị Android vật lý.
