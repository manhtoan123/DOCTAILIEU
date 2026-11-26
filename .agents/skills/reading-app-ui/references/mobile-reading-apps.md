# Mobile Reading App UI References

Distilled patterns from verified real mobile reading applications (never web portals) inspected for Thư Phòng.

## 1. MTC — Mê Truyện Chữ (`v1.3.2` Flutter XAPK)
- **Navigation (`MainPage`):** 4-tab bottom navigation (`Trang chủ`, `Tủ sách`, `Tìm kiếm`, `Cài đặt`) — for Thư Phòng, keep 3 library-first tabs without discovery/ranking bloat.
- **Library (`LibraryPage`):** Featured `RecentReadCard` ("Đọc tiếp Chương X") above the bookshelf + sort selector (`Mới nhất`, `Tăng dần / Giảm dần`).
- **Book Detail (`BookDetailPage`):** `BookDetailHeader` + collapsible `BookSynopsis` + inline `BookChapters` + fixed `BookBottomBar` at bottom (`Đọc ngay` / `Đọc tiếp Chương X`).
- **Reader (`ReadingPage`):** Tap to toggle `ReadingAppBar` + `ReadingBottomBar`; bundled serif reading fonts (Thư Phòng keeps `Literata` / `Lora` OFL instead of `Bookerly.ttf`); `ReadingSettingsBottomSheet` with theme swatches + font picker + live *"Văn bản mẫu"*; `ModalChapterList`; `TtsBottomSheet` (`Giọng đọc`, `Tốc độ đọc`, `Cao độ giọng`).

## 2. Legado MD3 (`HapeLee/legado-with-MD3` — Android Kotlin MD3, 343 UI files)
- **Reader Menu (`readMenuHelp.md`):** Top bar (chapter title + quick actions); Bottom bar with prev/next arrows sandwiching an interactive progress bar, 4 quick circular toggles (Search / Auto-scroll / Purify / Night mode), and 4 main triggers (`Mục lục` / `Nghe đọc` / `Giao diện chữ` / `Cài đặt`).
- **Display & Reading Options:** Independent layout vs shared layout across day/night themes, screen wake timeout, status/nav bar hiding, text alignment, and background TTS toggle.

## 3. Book's Story (`Acclorite/book-story` — Kotlin / Jetpack Compose Material You, 151 UI files)
- **Material 3 Hierarchy:** Rounded `16–20px` bottom sheets, tonal container surfaces, `navigationBarsPadding()` on bottom bars.
- **`ReaderBottomBar.kt` & `ReaderChaptersDrawer.kt`:** Interactive chapter progress scrubber bar + chapter drawer highlighting current reading chapter.
- **`ReaderSettingsBottomSheet.kt`:** Multi-tab `HorizontalPager` inside a single bottom sheet (*Chữ / Giao diện / Nghe*) + circular `ColorPreset` swatches with selection ring.

## 4. Anx Reader (`Anxcye/anx-reader` — Flutter + AI, 1,304 UI files)
- **Modular Reader Controls (`reading_page.dart`):** Separate `style_widget.dart`, `toc_widget.dart` (Chapters + Bookmarks tabs), `progress_widget.dart`, and `tts_widget.dart` (sleep timer + speed) with a compact `tts_fab.dart` mini control.
- **AI Separation:** AI views stay outside the prose flow without cluttering reading typography.

## 5. Readest (`readest/readest` — React/Next.js + Tauri Android/iOS/Desktop, 498 UI files)
- **Independent Theme Scopes (`styles/themes.ts`):** `ThemeScope: 'library' | 'reader'` lets Reader bars/sheets adapt to the active paper/OLED canvas while the Library stays consistent; automatic foreground contrast calculation.
- **Non-layout-shifting Toolbars (`HeaderBar.tsx`, `ProgressBar.tsx`):** Overlay top/bottom bars + subtle progress bar without resizing `.prose`.
- **`AutoScrollControl.tsx`:** Floating pill (`speed − / +`, pause/resume) that respects manual user scrolling.

## 6. LNReader (`LNReader/lnreader` — React Native Webnovel Reader, 1,290 UI files)
- **Long-Serial Chapter Lists (`NovelScreen.tsx`):** Downloaded/cached chapter badges, range batch-download UX (aligned with Thư Phòng's `OfflinePreloadPanel`), fast ascending/descending sort toggle, jump-to-current chapter, and `@gorhom/bottom-sheet` in `LibraryScreen.tsx`.

## 7. QuickNovel (`LagradOst/QuickNovel`) & Commercial Benchmarks
- **QuickNovel (`DownloadScreen` / `HistoryScreen`):** Chronological resume cards & clear per-book download status.
- **Moon+ Reader / ReadEra / Apple Books / Kindle / Fanqie:** Thin `3px` linear progress bars under covers, generous outer margins (`16–24px` mobile), OLED dark ink (`#b8bdb8` instead of glaring `#ffffff`), gentle vertical continuous scrolling.

## 8. Thư Phòng Architecture Guardrails (Verified in `private-novel/src/`)
- **Convert/AI Tap vs Chrome Toggle:** Almost every word in Convert/AI is a clickable `.word-token` button for `WordPopup`. Delegate `.reader` clicks: ignore `.word-token, button, a, input, select, textarea, .stv-word-popup, .reader-panel`, active text selections, and the tap that just dismissed `WordPopup`; rely on paragraph gaps/margins + scroll-up reveal in Convert/AI, and full center-tap in Raw mode.
- **`AndroidPullToRefresh` Collision:** Global window touch listener must ignore `[data-ptr-block]` (sheets, `WordPopup`, action sheet, `BackgroundActivityBanner`, scrubber, Bottom Nav) AND be disabled on the Reader route.
- **Playwright Strict Locators:** Never duplicate `"Đọc tiếp"` / `"Đọc từ đầu"` links in DOM (make `.story-read-actions` sticky via CSS instead). Keep E2E-locked classes, exact accessible names (`getByRole`), `data-ui-theme` attribute, and `EpubFrame` dark/grain colors (`#161b19`).
- **Capacitor Android Keyboard (`IME`):** `dvh` does not shrink under Chrome `resizes-visual`; cap modal sheets with `visualViewport.height` or add `interactive-widget=resizes-content`, and keep sheet inputs `>= 16px`.
