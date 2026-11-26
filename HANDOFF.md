# Private Novel

26/11/2026. [Chỉ mục](private-novel/docs/README.md) · [Quy tắc](AGENTS.md) · [Nhật ký](HANDOFF-LOG.md).

## Bản phát hành và tính năng

- [D1](private-novel/docs/AI-LOG-M0.md#kiểm-trước-phát-hành-d1-ngày-18112026): migration 0024, AI Worker `bf385001`/`d916be62` (26 free key), Pages **`dafd375d`** (rollback `d72c75d3`).
- [Kho chung](private-novel/docs/CLOUD-SYNC-RECOVERY.md) (`b14155e3`): tải danh mục nền, cache công khai, báo lỗi theo truyện.
- [Model AI](private-novel/docs/AI-FALLBACK-ORDER-SETTINGS.md) & Prewarm `1–3` chương (`Gemini 4 → Gemma 31B → Gemma 26B`), retry & [lease](private-novel/docs/AI-REPAIR-AND-TIMELINE-2026-11-01.md).
- [EPUB](private-novel/docs/EPUB-HTML-REPAIR.md): chia spine dài, giữ bytes nguồn, [tuyển tập](private-novel/docs/EPUB-ANTHOLOGY.md), [R2 Multipart 1,03 GiB](private-novel/docs/EPUB-LARGE-UPLOAD-OPTIONS.md) (D1 0026–0027). [Hiệu năng Reader](private-novel/docs/READER-PERFORMANCE.md).
- [Convert](private-novel/docs/DICTIONARY-PACKED-CACHE.md): Worker cục bộ, `PackedIndex v2`, [nghĩa Vietphrase ưu tiên](private-novel/docs/NAME-STV-2.md#nghĩa-vietphrase-ưu-tiên), [mặc định mở chương](private-novel/docs/DEFAULT-READER-MODE.md), [Regex chia chương](private-novel/docs/DOCUMENT-CHAPTER-REUSE.md).
- [Kho Name & Nguồn nhúng](private-novel/docs/LIBRARY-ACTION-REUSE.md): `EmbedWebSource` nối chương TXT từ web (`ixdzs8`/Pixiv/`chapter-append` SHA-256). [Dịch tạm](private-novel/docs/TEMPORARY-TRANSLATION.md): mặc định Tập `STV17`, tải URL (STV17 → `/api/web-fetch`), nhận Pixiv `Ctrl+Shift+D`, lưu vào `STV17`. [Đồng bộ](private-novel/docs/SYNC-ALL-1.md) `/api/state` + `/api/stv17/sync`.
- **STV17 (`DOCTAILIEU/stv17` v1.8.1)**: widget Pixiv thu gọn trên mobile, gửi chữ và ảnh sang Dịch tạm, lưu EPUB/TXT vào album PIXIV. Đồng bộ Name và Ngoại lệ, tải cập nhật ở `/settings/about`. Pages `cb7627fb`, ZIP SHA-256 `891edd5b...`.
- PWA `sw.js` chỉ cache phần lõi; [Offline & Chạy nền](private-novel/docs/BACKGROUND-AI-NOTIFICATION-M0.md) tối đa 100 chương ([chi tiết](private-novel/docs/OFFLINE-PRELOAD-M0.md)).
- [UI App & Reader](private-novel/docs/UI-REDESIGN-SPEC.md): `Trắng`/`Giấy` `#475a34` AA/`Tối`, Bottom Nav 3 mục, `RecentReadCard`, `BookBottomBar`, 5 nền đọc nhanh (`Xanh dịu`/`OLED`), Bottom Sheet Reader + hẹn giờ TTS.
- [Android](private-novel/docs/ANDROID-APK.md): APK `v0.3.0` (`versionCode=3`, 7 từ điển), **OTA `v0.3.3` (`0.3.3-20261126`)** (`minNativeVersionCode=3`). Pages `8859a1b8`.

## Ràng buộc

Local-first, giữ Album → Series → Truyện → Chương; bảo toàn bytes, SHA, atomicity, hủy; cloud ACK trước khi dọn local. Không chạm D:, không reset/clean/commit/push. AI secret ở server; TTS qua gateway đã duyệt.
