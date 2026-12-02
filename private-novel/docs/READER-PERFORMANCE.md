# Reader performance

## Convert scroll rendering

Convert renders token-level buttons so word selection and editing work; long chapters therefore create many more layout and paint nodes than the raw reader. 

### Experiment evaluated before release
1. **Direct text rendering for tokens without Name Image**: In `Reader.tsx`, if `x.token.nameImage` is absent (the vast majority of tokens), `x.text` is rendered directly as a text string instead of passing through `<NameImageText>`. This eliminates thousands of redundant `Set`, sort, slice, and `Fragment` allocations per render cycle.
2. **Scoping `content-visibility: auto` to Convert mode**: In `stv-layout.css`, Convert paragraphs after the first three use `content-visibility: auto` with an experimental `12em` intrinsic-size estimate, scoped directly via `.reader[data-reader-mode="convert"] .prose > [data-paragraph]:not(.speaking):nth-of-type(n+4)`. This replaces the slower `:has(...)` selector and explicitly keeps the active TTS `.speaking` paragraph eager to prevent unexpected layout jumps during audio playback.
3. **Preserving `<button>` semantics**: Token elements remain `<button>` to ensure full keyboard navigation, focus management, and accessibility invariants without unsupported assertions about element weight.

### Sources & References
- [Chrome: Defer rendering heavy content](https://developer.chrome.com/docs/modern-web-guidance/guides/performance/defer-rendering-heavy-content)
- [MDN: content-visibility](https://developer.mozilla.org/en-US/docs/Web/CSS/content-visibility)
- [MDN: contain-intrinsic-size](https://developer.mozilla.org/en-US/docs/Web/CSS/contain-intrinsic-size)
- [Yomitan Text Scanner](https://github.com/themoeway/yomitan)

### Verification & Review Verdict
- `npm.cmd run build` passed with clean exit using `.dsh-tmp/t/bld` temp directory.
- Targeted tests: 93 tests passed across 5 test files (`reader-word-edit.test.ts`, `reader-word-actions.test.ts`, `polish-word-blocks.test.ts`, `name-images.test.ts`, `reader-route.test.ts`).
- **Independent review verdict**:
  - *Direct text render branch*: **PASS**. Preserves text nodes, Name image handling, token click delegation, keyboard navigation, and zero state mutation.
  - *CSS `content-visibility: auto`*: **FINDINGS / HOLD FOR REAL DEVICE VALIDATION**. Before production deploy, verify scroll stability on long chapters with mixed dialogue and narrative across Chrome/Edge Windows and Chrome Android:
    1. First-pass scroll down and scroll up (scrollbar thumb jitter check).
    2. Reload mid-chapter (`scrollIntoView` at target paragraph index).
    3. Font size changes and Raw ↔ Convert mode switches (`restoreReadingAnchor`).
    4. TTS audio follow (`.speaking` exemption and center auto-scroll).
    5. Keyboard Tab/Enter/Space navigation and text phrase selection across paragraphs.
- Edge Windows automated smoke on the built preview (synthetic mixed-length chapter, 220 paragraphs, cloud APIs mocked): saved paragraph 100 and Enter lookup passed. After opening the word popup with Enter and switching to Raw, paragraph 100 left the viewport with the CSS enabled and stayed visible with the CSS disabled in the same build. Over five wheel inputs the document height shrank by 5,344 px with CSS enabled and stayed constant with CSS disabled. These height samples do not measure frame timing. Pixel 7 emulation kept paragraph 100 visible on the mode switch but also showed changing document height.
- Deployment remains held. Real Android, font changes and TTS follow remain unverified. Evidence: `.dsh-tmp/reader-perf/scroll-smoke-ab.log`.

## EPUB Convert render and frame indexing · 12/11/2026

EPUB Convert could repeat expensive work when unrelated Reader state changed: rebuilding converted spine nodes and joined text, reapplying polished output, and serializing the complete EPUB layout/content signatures. These derived values now use `useMemo` keyed to their actual input references. The opaque EPUB bridge also used a DOM `Range` for every text node to find offsets inside a converted wrapper. It now walks each wrapper's text nodes once with a consumed-character counter. TTS updates binary-search the ordered text-node offsets and create ranges only for nodes intersecting the current sentence; word-selection styling scans all token spans only when the selected range changes.

The approach follows React's guidance to cache expensive calculations while dependencies remain unchanged ([`useMemo`](https://react.dev/reference/react/useMemo)); it preserves EPUB's token buttons, word selection, and TTS range mapping. Targeted `epub-render-security-review.test.ts`: 8/8 pass, including a synthetic 2,000-word update checking one `Range.setStart`, exact highlighted text, selected-word offset, and one token-span scan across two TTS updates. `npm.cmd run build` passed. Production Pages deployment `29c07660` on `master`, rollback `13aee3d4`. Canonical HTML and bridge returned HTTP 200; production bridge SHA-256 matches the built source. This deployment includes unrelated existing dirty-tree changes. No frame-time benchmark or real-device measurement was made.

### Production release · 11/11/2026
Pages production deployment 84660ae0 on master. Rollback point a51be252. The release keeps direct text for tokens without Name Image and removes the experimental content-visibility rule and its mode attribute. The reconstructed baseline matched the production JS and CSS SHA-256 before the Reader change. Final build passed. Preview and production smoke passed on Windows Edge and Pixel 7 emulation with cloud APIs mocked. Both restored paragraph 100, opened token lookup with Enter, retained the paragraph on switching to Raw, and showed stable document height over five wheel inputs. Production returned HTTP 200 and the JS SHA-256 matched the release artifact. Real Android, TTS and frame timing were not measured. Logs in .dsh-tmp/reader-perf/text-*.log.

## Reader EPUB khi bridge không tải được · 18/11/2026

Reader rơi về văn bản nếu frame không xác nhận bố cục sau 10 giây. Bản EPUB tổng hợp tái hiện thông báo khi đường dẫn bridge độc lập bị thiếu. Bridge tin cậy nay nằm sẵn trong frame sandbox, dùng nonce của frame và SHA-256 cố định trong CSP của trang cha. Khi sửa bridge, cần cập nhật hash cho nội dung script sau chuẩn hóa xuống dòng, rồi chạy E2E và kiểm tra CSP thật. Đường dẫn cũ vẫn phục vụ các phiên đã mở bản cũ.

Khi Reader đã kiểm SHA và mở một file EPUB dùng chung, nó giữ một chỉ mục ZIP trong bộ nhớ và tái dùng khi đổi chương hoặc chuyển truyện trong cùng tuyển tập. Mỗi lần mở vẫn xác nhận truyện và nguồn trên IndexedDB. Lần đầu, hoặc khi tải lại trang, vẫn mở và xác minh nguồn. Tài nguyên chương vẫn kiểm CRC và giới hạn ảnh hiện có. Chưa xác định được lỗi mạng cụ thể trong phiên người dùng.

Các hướng tiếp theo là hiển thị chữ trước và nạp ảnh gần vùng đọc, giữ bộ nhớ đệm ảnh và CSS có giới hạn để chuyển chương, và thử tải tài nguyên cần thiết từ Kho chung theo từng khoảng byte với kiểm toàn vẹn. Đo riêng thời gian đến chữ đầu, ảnh đầu và chuyển chương trước khi chọn biện pháp. [MDN về script-src](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src) · [Foliate JS](https://github.com/johnfactotum/foliate-js/blob/main/epub.js)

Bản dựng đạt. Trước sửa, ca tổng hợp thiếu đường dẫn bridge không hiện được frame. Sau sửa, E2E preview 7/7 ca chạy, thử CSP/EPUB tuần tự 47/47, ca cache xác nhận ba lần mở chỉ đọc ZIP một lần. Full suite 2.853 đạt, 46 lỗi, 7 bỏ qua; các ca EPUB/CSP timeout chạy lại đạt, còn lỗi ngoài phạm vi. Pages b0e55fe8 phát hành đồng thời và chứa bản sửa, canonical index-DcPcISaG.js và CSP khớp hành vi. Smoke online 4/4 bằng dữ liệu tổng hợp trên Edge desktop và Pixel 7 mô phỏng. Chưa đo thời gian mở lại EPUB 1,03 GiB trên thiết bị người dùng.


## Tối ưu CPU Tủ sách, Memo hóa ReaderProse & Chia nhỏ mã nguồn · 26/11/2026

- **Tủ sách & Album:** Bổ sung `buildTitleSignatures` ([`title-signature.ts`](../src/features/library/services/title-signature.ts)) tiền tính hậu tố JSON dùng chung (`global`, `dictionaries`) qua `useMemo` tại [`App.tsx`](../src/App.tsx) thay cho `JSON.stringify` lặp theo từng sách khi tìm kiếm; bổ sung `groupBooksByAlbum` ([`album-tree.ts`](../src/features/library/services/album-tree.ts)) gom nhóm `Map<albumPath, Book[]>` một lượt trong [`AlbumShelf.tsx`](../src/features/library/components/AlbumShelf.tsx) kết hợp `useMemo` cho `booksByAlbum`, `reading` và `groups`, bảo toàn cây `Album → Series → Truyện` và cách ly `/phong-toi`.
- **Memo hóa ReaderProse:** Tách `ReaderParagraphRow = memo(...)` trong [`ReaderProse.tsx`](../src/features/reader/components/ReaderProse.tsx), giữ hằng `EMPTY_PIECES` và tính `localSentence`, `selectedStart`, `selectedEnd` theo từng đoạn văn; ổn định callback `readerClick` và `openParagraph` bằng `useCallback` tại [`Reader.tsx`](../src/features/reader/components/Reader.tsx) và [`TemporaryTranslation.tsx`](../src/features/names-convert/components/TemporaryTranslation.tsx) (`EMPTY_IMAGE_MATCHES`) để khi TTS chạy từng câu hoặc prewarm đổi trạng thái, chỉ 1–2 đoạn văn có thay đổi mới re-render thay vì diff lại toàn bộ `.word-token`.
- **Chia nhỏ mã nguồn an toàn offline:** Chuyển 14 màn hình/bảng ngoài Tủ sách sang `React.lazy` + `Suspense` trong [`App.tsx`](../src/App.tsx) (`Reader`, `StoryDetail`, `TemporaryTranslation`, `ImportDialog`, `LibraryManagement`, `BookNamesSettings`, `SharedSyncPanel`, `DictionaryPanel`, `AiSettingsWorkspace`, `AiLogPage`, `BackupPanel`, `CloudPanel`, `AppUpdatePanel`, `Stv17ExtensionPanel`).
- **Kết quả kiểm chứng:** Unit `tests/title-signature.test.ts` (`2/2`), `tests/reader-prose-memo.test.ts` (`2/2`), `tests/android-back-stack.test.ts` (`3/3`) và cụm unit liên quan (`12/12` file, `66/66` ca, exit `0`). Build Web `VITE_TTS_GATEWAY=capcut-v2` giảm entry chính còn `index-QOlpZZRX.js` (`939,79 kB`, gzip `302,84 kB`), tách `Reader` (`144,58 kB`), `StoryDetail` (`46,62 kB`), `ReaderProse` (`43,97 kB`), `AiSettingsWorkspace` (`41,15 kB`), `TemporaryTranslation` (`37,96 kB`), `ImportDialog` (`33,89 kB`), `AiLogPage` (`30,12 kB`) và các bảng cài đặt; `tests/pwa-shell.test.ts` (`3/3`) xác nhận `dist/sw.js` cache đủ `56` URL (`SHELL_URLS`, `0` asset không tùy chọn bị thiếu); dry-run `collectOtaFiles` cho `76` mục (`< 500`, `2.038.319` byte). Smoke Playwright trên Pages `7e89dc18` (`desktop-1280x800` & `pixel-7-412x915`) và chế độ offline `context.setOffline(true)` xác nhận tải lại và điều hướng các màn hình lazy với `pageErrors=0`, `failedAssets=0`. Chưa đo frame timing trên điện thoại Android thật.