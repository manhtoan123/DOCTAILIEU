# Private Novel

02/12/2026. [Chỉ mục](private-novel/docs/README.md) · [Quy tắc](AGENTS.md) · [Nhật ký](HANDOFF-LOG.md) · [Khảo sát bản GitHub và kết quả kiểm tra](private-novel/docs/PROJECT-SNAPSHOT-2026-12-02.md).

## Bản phát hành và tính năng

- [D1](private-novel/docs/AI-LOG-M0.md#kiểm-trước-phát-hành-d1-ngày-18112026): `0024`–`0030` (`0030` fencing/GC `pending` >24h + `replacement_prior`; `used_bytes=7.519.295.005`, `reclaimed=1.842.302.679`, trống `1.480.704.995` B), AI Worker **`a7ef82bb`** (rollback `63116191`; `14` key), Pages **`c6cfa9d8`** (rollback `0c346b8d`; `index-DvUDGBpN.js`, cho chỉnh sửa/nhập vào truyện/sao chép/đặt lại `Danh sách $Name để sao chép` ở Tìm và dịch Name).
- [Kho chung](private-novel/docs/CLOUD-SYNC-RECOVERY.md) (`b14155e3`): catalog nền, cache công khai, báo lỗi theo truyện; tối ưu `format`/`catalogFormatSql`; AI Worker bật `enable_request_signal`.
- [Model AI](private-novel/docs/AI-FALLBACK-ORDER-SETTINGS.md), [Lưu bền bản dịch](private-novel/docs/AI-COMPLETED-CHAPTER-REUSE-2026-11-02.md#nâng-cấp-lưu-trữ-bền-vững-bản-dịch-ai--26112026) (`thu-phong-ai-translations-v1`), Prewarm `1–3` chương (`Gemini 4→Gemma 31B→Gemma 26B`), retry & [lease](private-novel/docs/AI-REPAIR-AND-TIMELINE-2026-11-01.md).
- [EPUB](private-novel/docs/EPUB-HTML-REPAIR.md): chia spine dài, giữ bytes nguồn, [tuyển tập](private-novel/docs/EPUB-ANTHOLOGY.md), [R2 Multipart & GC 0030](private-novel/docs/EPUB-LARGE-UPLOAD-OPTIONS.md). [Hiệu năng Reader](private-novel/docs/READER-PERFORMANCE.md): `ReaderParagraphRow`, `React.lazy` 14 màn.
- [Convert](private-novel/docs/DICTIONARY-PACKED-CACHE.md): Worker cục bộ, `PackedIndex v2`, [Vietphrase ưu tiên](private-novel/docs/NAME-STV-2.md#nghĩa-vietphrase-ưu-tiên), [mặc định mở chương](private-novel/docs/DEFAULT-READER-MODE.md), [Regex](private-novel/docs/DOCUMENT-CHAPTER-REUSE.md).
- [Kho Name & Nguồn nhúng](private-novel/docs/LIBRARY-ACTION-REUSE.md): `EmbedWebSource` TXT. [Dịch tạm](private-novel/docs/TEMPORARY-TRANSLATION.md): mặc định `STV17`, tải URL, Pixiv `Ctrl+Shift+D`. [Đồng bộ](private-novel/docs/SYNC-ALL-1.md) `/api/state` + `/api/stv17/sync`.
- **STV17 (`D:\Dev\stv17` v1.8.4 — 1 thư mục)**: tab nép mép tối/sáng, sửa `readSyncState` & chặn ghi đè rỗng extension + `/api/stv17/sync` (R2 `1.8.4`).
- PWA `sw.js` (`18` `.woff2` + lazy chunks); [Offline & Chạy nền](private-novel/docs/BACKGROUND-AI-NOTIFICATION-M0.md) hỗ trợ AI nền, prewarm `+1..+3` & 100 chương ([chi tiết](private-novel/docs/OFFLINE-PRELOAD-M0.md)).
- [UI App & Reader](private-novel/docs/UI-REDESIGN-SPEC.md) · [Web vs App](private-novel/docs/WEB-VS-APP-UX-GUIDE.md): tách bề mặt `App`/`Web`, `Lưới`/`Danh sách` màn hẹp, font OFL, `RecentReadsShelf`, 8 nền đọc, Wake Lock, tự cuộn, nút `Đang đọc` ở Mục lục.
- [Android](private-novel/docs/ANDROID-APK.md): **APK `v0.5.1`** (`versionCode=6`, `37.200.088` B, SHA `a932434a...`) + **OTA `v0.5.25`** (`0.5.25-20261202`, `minNativeVersionCode=5`, `2.199.683` B, SHA `8a3cc6a4...`, [bảng Tác vụ cho dịch AI và tải offline](private-novel/docs/BACKGROUND-AI-NOTIFICATION-M0.md#giao-diện-tác-vụ-trên-android--02122026)).

## Ràng buộc

Local-first, giữ Album → Series → Truyện → Chương; bảo toàn bytes, SHA, atomicity, hủy; cloud ACK trước khi dọn local. Không chạm D:, không reset/clean/commit/push. AI secret ở server; TTS qua gateway đã duyệt.
