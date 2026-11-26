# Nghiên cứu thiết kế lại giao diện app Thư Phòng (REA App Đọc Truyện Di Động)

Ngày: 26/11/2026 · Phạm vi: tài liệu phân tích & đối chiếu **các ứng dụng đọc truyện di động thực tế (chỉ app)** nhằm định hướng thiết kế lại Thư Phòng (`private-novel/`). Đặc tả kỹ thuật chi tiết và bảng token đã được chốt tại [UI-REDESIGN-SPEC.md](UI-REDESIGN-SPEC.md).

---

## 1. Kết quả REA app thương mại tiếng Việt: Mê Truyện Chữ (`MTC 1.3.2` XAPK)

Gói `com.app.metruyenchu` (`44,4 MB`, `versionCode=11`, `minSdk=24`, `targetSdk=36`) xây dựng bằng **Flutter + Dart** (`go_router`, `riverpod`, `adaptive_theme`, `google_fonts`, `flutter_tts`, `objectbox`, `hive_ce`, `sqflite_common`). Qua bóc tách trực tiếp `libapp.so` (239 file Dart, 206 chuỗi UI tiếng Việt):

- **Điều hướng chính (`MainPage`):** 4 tab dưới đáy màn hình (`Trang chủ`, `Tủ sách`, `Tìm kiếm`, `Cài đặt`) tối ưu thao tác một tay.
- **Tủ sách (`LibraryPage` & `RecentReadCard`):** ghim thẻ **Đọc tiếp** (*"Đọc tiếp Chương ..."*) ngay trên cùng trước lưới/danh sách; tab `Tủ sách` / `Đánh dấu`; sắp xếp `Mới nhất` / `Tăng dần` / `Giảm dần`.
- **Chi tiết truyện (`BookDetailPage` & `BookBottomBar`):** `BookDetailHeader` + `BookSynopsis` thu gọn + `BookChapters` xem trước + **thanh CTA ghim đáy cố định (`BookBottomBar`)** với nút *"Đọc ngay"* / *"Đọc tiếp Chương ..."*.
- **Trình đọc (`ReadingPage` & `ReadingNovelView`):** chạm để bật/tắt `ReadingAppBar` + `ReadingBottomBar`; hỗ trợ **Bottom Sheet** đồng bộ (`ReadingSettingsBottomSheet` với *"Văn bản mẫu"*, `ModalChapterList`, `TtsBottomSheet` chọn *Giọng đọc*, *Tốc độ đọc*, *Cao độ giọng*); đóng gói `Bookerly`, `Literata Variable`, `Palatino` (Thư Phòng chọn giữ `Literata` / `Lora` OFL sẵn có, không đóng gói `Bookerly` bản quyền Amazon).
- **Bỏ qua:** `applovin_max` (quảng cáo), `revenuecat` (VIP/gói cước), bình luận/đánh giá cộng đồng, đăng nhập bắt buộc.

> **Trạng thái tải APK thương mại CN/VN khác:** `WeRead` (`com.tencent.weread`), `Fanqie` (`com.dragon.read`), `Qidian Reading` (`com.qidian.QDReader`), `Tàng Thư Viện` và `Truyện YY` không mở liên kết tải `.apk` sạch trực tiếp không qua store/anti-bot (nên không vượt rào; gói `dldir1.qq.com/qqfile/crm/qidian/` đã xác minh là ứng dụng Qidian CRM doanh nghiệp nên đã loại bỏ).

---

## 2. REA mã nguồn UI từ 5 app đọc truyện mã nguồn mở hàng đầu

Đã tải và trích xuất trực tiếp cấu trúc UI & tính năng từ kho chính chủ trên GitHub:

| Ứng dụng | Stack & Quy mô UI | Bằng chứng thực tế rút ra cho Thư Phòng |
|---|---|---|
| **Legado MD3** ([`HapeLee/legado-with-MD3`](https://github.com/HapeLee/legado-with-MD3)) | Android Kotlin MD3 (343 file UI) | Tài liệu menu đọc thật [`readMenuHelp.md`](https://github.com/HapeLee/legado-with-MD3/blob/main/app/src/main/assets/web/help/md/readMenuHelp.md): thanh trên (tên chương), giữa-trái (điều khiển độ sáng), thanh đáy có thanh tiến độ giữa *Chương trước / Chương sau*, 4 nút tròn tác vụ nhanh (*Tìm toàn văn / Tự cuộn / Tinh lọc / Đêm*) và 4 mục chính (*Mục lục / Nghe đọc / Giao diện chữ / Cài đặt*). |
| **Book's Story** ([`Acclorite/book-story`](https://github.com/Acclorite/book-story)) | Android Kotlin / Jetpack Compose Material You (151 file UI) | `ReaderBottomBar.kt` dùng thanh tua tiến độ chương ngay giữa 2 mũi tên + `navigationBarsPadding()`; `ReaderSettingsBottomSheet.kt` dùng `HorizontalPager` chia tab gọn; `ReaderChaptersDrawer.kt` nhảy & làm nổi bật chương hiện tại; `BookInfoLayoutActions.kt` bố trí nút hành động rõ ràng. |
| **Anx Reader** ([`Anxcye/anx-reader`](https://github.com/Anxcye/anx-reader)) | Cross-platform Flutter + AI + TTS (1.304 file UI) | Tách rõ `reading_page.dart` với bộ 4 module bottom sheet (`style_widget.dart`, `toc_widget.dart`, `progress_widget.dart`, `tts_widget.dart` có hẹn giờ + `tts_fab.dart` thu gọn); `toc_widget.dart` tách 2 tab Mục lục & Bookmark; tách khu AI (`ai_page.dart`) không che lấp văn bản đọc. |
| **Readest** ([`readest/readest`](https://github.com/readest/readest)) | React/Next.js + Tauri Android/iOS/Desktop (498 file UI) | Kiến trúc [`themes.ts`](https://github.com/readest/readest/blob/main/apps/readest-app/src/styles/themes.ts) tách `ThemeScope: 'library' \| 'reader'` + tự tính tương phản; [`HeaderBar.tsx`](https://github.com/readest/readest/blob/main/apps/readest-app/src/app/reader/components/HeaderBar.tsx) & [`ProgressBar.tsx`](https://github.com/readest/readest/blob/main/apps/readest-app/src/app/reader/components/ProgressBar.tsx) overlay không làm nhảy chữ; [`AutoScrollControl.tsx`](https://github.com/readest/readest/blob/main/apps/readest-app/src/app/reader/components/AutoScrollControl.tsx) nổi dạng pill tốc độ `−/+`. |
| **LNReader** ([`LNReader/lnreader`](https://github.com/LNReader/lnreader)) | React Native Android chuyên webnovel (1.290 file UI) | `NovelScreen.tsx` & `DownloadCustomChapterModal.tsx` xử lý truyện nhiều nghìn chương: badge đã tải offline trên từng chương, đảo chiều mục lục nhanh, nhảy tới chương chưa đọc, `@gorhom/bottom-sheet` ở `LibraryScreen.tsx` và bộ CSS `tts.css` / `toolWrapper.css`. |

---

## 3. Hiện trạng Thư Phòng & Tham chiếu chi tiết

- So sánh với code hiện tại trong [`App.tsx`](../src/App.tsx), [`ReaderTools.tsx`](../src/features/reader/components/ReaderTools.tsx), [`ReaderFloatingTools.tsx`](../src/features/reader/components/ReaderFloatingTools.tsx), [`StoryDetail.tsx`](../src/features/library/components/StoryDetail.tsx) cho thấy app **đã có sẵn** nhiều nền tảng mạnh (`PaperControls` chỉnh độ ấm/vân giấy, 8 font gồm `Literata`/`Lora`/`Palatino`, `Volume Booster 200%`, 14 ô màu tùy biến, Bottom Action Sheet trên `<=600px`), nhưng bị **xung đột CSS 3 lớp** (`style.css` + `stv-layout.css` + `ui-theme.css`) và thiếu cấu trúc điều hướng/đọc chuẩn app di động.
- Toàn bộ bảng token **Trắng / Giấy (`#475a34` AA) / Tối**, 5 nền trang đọc (`Trắng / Giấy ngà / Xanh dịu mắt / Tối dịu / Đen OLED`), lộ trình gỡ STV (`T0→T3`), 8 ràng buộc E2E khóa cứng, thiết kế từng màn hình và 5 rủi ro kỹ thuật (`AndroidPullToRefresh`, `EpubFrame`, `WordPopup` vs tap-toggle, gộp `Status Lane`, Capacitor IME/`Back`) được ghi đầy đủ trong **[UI-REDESIGN-SPEC.md](UI-REDESIGN-SPEC.md)**.
- Quy trình & danh sách 16 skill phục vụ thiết kế xem tại [SKILLS-REFERENCE.md](SKILLS-REFERENCE.md) và [`.agents/skills/reading-app-ui/SKILL.md`](../../.agents/skills/reading-app-ui/SKILL.md).
