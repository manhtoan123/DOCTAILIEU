# Private Novel

25/11/2026. [Chỉ mục](private-novel/docs/README.md) · [Quy tắc](AGENTS.md) · [Nhật ký](HANDOFF-LOG.md).

## Bản phát hành và tính năng

- [Hạn mức D1](private-novel/docs/AI-LOG-M0.md#kiểm-trước-phát-hành-d1-ngày-18112026): migration 0024, AI Worker `bf385001`, Pages `9a27a897`.
- Kho chung Pages `b14155e3`: tải danh mục nền, cache công khai và báo lỗi đồng bộ theo truyện. [Chi tiết](private-novel/docs/CLOUD-SYNC-RECOVERY.md).
- [Thứ tự model AI](private-novel/docs/AI-FALLBACK-ORDER-SETTINGS.md) & Prewarm `1–3` chương cố định model theo bậc đệm (`Đệm đầy Gemini 4 → Đệm vừa Gemma 31B → Đệm cạn Gemma 26B`), tự thử lại liên tục và xoay 26 free key trên AI Worker `d916be62`. [Giới hạn retry và lease](private-novel/docs/AI-REPAIR-AND-TIMELINE-2026-11-01.md).
- [EPUB](private-novel/docs/EPUB-HTML-REPAIR.md): chia spine dài, xem trước khi nhập, giữ bytes nguồn, [tuyển tập 150 truyện](private-novel/docs/EPUB-ANTHOLOGY.md) và [R2 Multipart 1,03 GiB](private-novel/docs/EPUB-LARGE-UPLOAD-OPTIONS.md) (D1 0026–0027, mốc SHA `128 KiB`). [Hiệu năng Reader](private-novel/docs/READER-PERFORMANCE.md).
- [Convert](private-novel/docs/DICTIONARY-PACKED-CACHE.md): Worker cục bộ, `PackedIndex v2`, [lưu nghĩa Vietphrase lên đầu](private-novel/docs/NAME-STV-2.md#nghĩa-vietphrase-ưu-tiên), [mặc định mở chương](private-novel/docs/DEFAULT-READER-MODE.md) (`raw`/`convert`), [Regex Lookbehind chia chương](private-novel/docs/DOCUMENT-CHAPTER-REUSE.md).
- [Kho Name](private-novel/docs/LIBRARY-ACTION-REUSE.md) mở sẵn sửa & nạp Tập Name; [Dịch tạm](private-novel/docs/TEMPORARY-TRANSLATION.md) dùng chung khung chương TXT/NameDiscovery; [Đồng bộ `/api/state`](private-novel/docs/SYNC-ALL-1.md) cho Tập Name, thứ tự model, nghĩa ưu tiên, khóa Name chung AI, prompt công cụ và mốc đọc tiếp.
- PWA web dùng `manifest.webmanifest` và `sw.js` chỉ cache phần lõi (bỏ qua API, đăng nhập và chunk PDF/DOCX nặng).
- [Tải trước offline & Chạy nền](private-novel/docs/BACKGROUND-AI-NOTIFICATION-M0.md): tải trước tối đa 100 chương TXT/EPUB ([chi tiết](private-novel/docs/OFFLINE-PRELOAD-M0.md), chọn model cố định, Audio tùy chọn chạy sau AI, sửa Name offline tự đồng bộ); rời Reader giữ dịch AI chạy nền (`BackgroundActivityBanner`, Web Notification `sw.js` và Android Foreground Service).
- [Android APK](private-novel/docs/ANDROID-APK.md): bản release `v0.3.0` (`versionCode=3`, khóa ký RSA cố định ngoài Git) kèm 7 từ điển + 4 `PackedIndex v2`, tự cập nhật OTA/APK qua `/api/app/update` trên R2, Foreground Service `dataSync` (`BackgroundWorkService`) và OTA `v0.3.1` (`0.3.1-20261125`) thêm kéo xuống tải lại trang. Pages `843bf787`.

## Ràng buộc

Local-first, giữ tác giả Album → series Album con → truyện → chương. Bảo toàn bytes, SHA, atomicity và hủy. Cloud ACK đi trước dọn local, không tự nhập lại truyện cũ. Không chạm D:, không reset/clean hay tự commit/push. AI secret chỉ ở server, tối đa hai key cho phần khác nhau theo lease có sẵn, TTS dùng gateway đã duyệt.
