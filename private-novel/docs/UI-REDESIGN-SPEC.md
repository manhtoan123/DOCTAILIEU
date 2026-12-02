# Đặc tả thiết kế lại giao diện & tính năng App Thư Phòng

Ngày: 26/11/2026 (cập nhật 28/11/2026) · Phạm vi: tài liệu kiến trúc & đặc tả giao diện cho `private-novel/` (Chrome/Edge Windows, Chrome Android PWA, Android Capacitor APK `vn.thuphong.reader`). Xem thêm **[Phân tích xu hướng sở thích & Kim chỉ nam thiết kế Web vs App](WEB-VS-APP-UX-GUIDE.md)** khi nâng cấp giao diện tương lai.
Cơ sở thực chứng: kết quả REA trực tiếp **MTC v1.3.2 XAPK** + 5 app đọc truyện mã nguồn mở (**Legado MD3**, **Book's Story**, **Anx Reader**, **Readest**, **LNReader**) và **bản phản biện Design Director bởi Claude Opus 5.5 (`claude-opus-5-5`)**.

> **Ghi chú trung thực về nguồn:** Các gói APK thương mại khác (`Qidian Reading com.qidian.QDReader`, `WeRead`, `Fanqie`, `Tàng Thư Viện`, `Truyện YY`) không mở tải `.apk` trực tiếp sạch từ trang chủ (hoặc bị chặn anti-bot/store, không vượt rào). Tên tệp `dldir1.qq.com/qqfile/crm/qidian/` đã kiểm tra là gói CRM doanh nghiệp, đã loại bỏ khỏi dữ liệu đối chiếu.

---

## 0. Kết luận kiến trúc cốt lõi

1. **Vỏ ứng dụng (`App Shell`) và Tủ sách đã có nền token tốt (`--ui-*`)**; cảm giác "giống trang web" chủ yếu do **bố cục**: chỉ có thanh điều hướng trên đầu, thiếu thẻ **Đọc tiếp**, nút CTA ở `StoryDetail` bị trôi khi cuộn. Sửa phần này chủ yếu là CSS/bố cục, ít đụng logic.
2. **Trình đọc (`Reader`) là nơi tích tụ nợ CSS lớn nhất:** [`stv-layout.css`](../src/features/reader/styles/stv-layout.css) kéo theo một hệ giao diện thứ hai (màu `#337ab7`, bo góc `3px`, font `Arial`, các hộp nổi xám góc dưới bên phải `right: 65px`), buộc [`ui-theme.css`](../src/shared/styles/ui-theme.css) phải vá đè bằng selector `:root[data-ui-theme] ...`.
3. **Xung đột chạm trung tâm ở Reader:** ở chế độ `Convert` / `AI`, gần như mọi từ trên màn hình đều là nút `.word-token` để mở [`WordPopup`](../src/features/reader/components/WordPopup.tsx). Không thể chép nguyên cơ chế "chạm giữa màn hình để bật/tắt thanh công cụ" của MTC/Legado mà phải có quy tắc phân luồng riêng (§4.C).
4. **Có 8 giá trị giao diện đang bị E2E Playwright khóa cứng** (màu popup từ, màu badge prewarm `ready`, nền tối EPUB `#161b19`, khung `.prose`, cỡ tiêu đề tủ sách) — lộ trình gỡ bỏ STV phải né có chủ đích hoặc cập nhật test song song (§2.4).
5. **Hai nền đọc mới (`Xanh dịu mắt`, `Đen OLED`):** nếu lưu thành ID `theme` mới sẽ làm đổi cấu trúc dữ liệu đồng bộ/backup (`normalizeUiTheme` tự đưa giá trị lạ về `sepia`); cần chốt Phương án A (không đổi schema) hay B (§2.3, §5).

---

## 1. Tính năng rút ra từ REA app đọc truyện: Nên lấy vs Loại bỏ

### P0 — Đổi mới UI/UX ngay (không đổi schema dữ liệu, không thêm provider)

| # | Tính năng | Bằng chứng từ REA app | Áp dụng vào Thư Phòng |
|---|---|---|---|
| 1 | **Thanh trên + Thanh dưới dạng overlay**, ẩn/hiện khi chạm hoặc cuộn, **không làm nhảy chữ** | MTC `ReadingAppBar`/`ReadingBottomBar`; Legado `readMenuHelp.md`; Readest [`HeaderBar.tsx`](https://github.com/readest/readest/blob/main/apps/readest-app/src/app/reader/components/HeaderBar.tsx) | Hợp nhất logic cuộn của [`ReaderFloatingTools.tsx`](../src/features/reader/components/ReaderFloatingTools.tsx) và `focusMode` thành 1 trạng thái `chromeVisible` |
| 2 | **Bottom Sheet (`<=768px`)** cho Mục lục, `Aa`, TTS, AI | MTC `ReadingSettingsBottomSheet`/`ModalChapterList`/`TtsBottomSheet`; Book's Story `ReaderBottomSheet.kt`; LNReader `@gorhom/bottom-sheet` | Giữ nguyên DOM/id/role của `ReaderPanel` trong [`ReaderTools.tsx`](../src/features/reader/components/ReaderTools.tsx), đổi trình bày thành sheet vuốt từ đáy |
| 3 | **Thẻ `Đọc tiếp` (`RecentReadCard`)** ở đầu Tủ sách | MTC `LibraryPage`/`RecentReadCard`; QuickNovel `HistoryScreen` | Thẻ nổi ưu tiên đặt ngay trên thanh tìm kiếm/lọc (§3.2) |
| 4 | **Thanh hành động ghim đáy (`Sticky BookBottomBar`)** trên `StoryDetail` | MTC `BookBottomBar`; Book's Story `BookInfoLayoutActions.kt` | Giữ nguyên DOM `.story-read-actions` sẵn có trong [`StoryDetail.tsx`](../src/features/library/components/StoryDetail.tsx), đặt `position: sticky; bottom: 0` (không nhân đôi link) |
| 5 | **Đảo chiều mục lục (`Mới nhất ↔ Từ đầu`) + nhảy tới chương đang đọc** | LNReader `NovelScreen.tsx` / `JumpToChapterModal` | Bổ sung vào `StoryDetail` và `ReaderToc` |
| 6 | **Thanh tiến độ `3px` dưới bìa truyện + % đã đọc** | Readest `Bookshelf.tsx`; chuẩn Kindle/Moon+ | Đặt trong `.cover` ở cả 3 kiểu xem Tủ sách |
| 7 | **Thanh tua nhanh chương (scrubber)** ở đáy Reader | Book's Story `ReaderBottomBar.kt`; Anx `progress_widget.dart`; Legado | Hàng trên của Bottom Bar (nhảy chương khi thả tay) + viền tiến độ cuộn `2px` dưới Top Bar |
| 8 | **Bottom Navigation Bar (`<=768px`)** gồm 3 mục chính | MTC `MainPage` | Dùng CSS đưa chính `<nav aria-label="Điều hướng chính">` trong [`App.tsx`](../src/App.tsx) xuống đáy màn hình mobile |
| 9 | **Nút tròn chọn nền + chọn font kèm `"Văn bản mẫu"`** | MTC `ReadingThemeSelector` / `ReadingFontSelector`; Book's Story | Đưa lên mặt chính Sheet `Aa` (§3.4) |
| 10 | **Tách phạm vi theme `Tủ sách` (`--ui-*`) và `Trang đọc` (`--rd-*`)** | Readest `ThemeScope: 'library' \| 'reader'` | Thanh công cụ trong Reader ăn theo nền trang đang đọc để dịu mắt |

### P1 — Cải tiến tính năng đọc & nghe (logic nhỏ, không đổi schema)
- **Nhãn `AI` và `♪` trên dòng mục lục:** chỉ kiểm tra key cache trong `thu-phong-offline-v1` cho **60 dòng đang hiển thị** trên trang (giữ nguyên nguyên tắc của `StoryDetail` là không đọc toàn bộ văn bản chương).
- **Hẹn giờ tắt nghe sách (Sleep Timer `15/30/60 phút / Hết chương`) + thanh mini-player `56px`** khi thu gọn TTS (học Anx `tts_widget.dart`/`tts_fab.dart`). Chuyển nút `Volume Booster (200%)` từ cài đặt chữ sang sheet TTS.
- **Giữ sáng màn hình khi đang đọc / đang nghe:** dùng chuẩn trình duyệt Web Wake Lock API (không cần thêm plugin mới).
- **Thêm 2 nền đọc dịu mắt:** `Xanh dịu mắt` và `Đen OLED` (§2.3).
- **Cuộn tự động (Auto-scroll pill):** tích hợp gọn tốc độ `− / +` dùng chung biến chống xung đột cuộn `manualScrollUntil` / `readingScrollEpoch` của [`Reader.tsx`](../src/features/reader/components/Reader.tsx).

### P2 — Cân nhắc sau (cần duyệt riêng / mở M0 nếu thêm dữ liệu)
- **Thêm 2 chủ đề trang đọc tham khảo từ [Novara Demo](https://www.appnovara.xyz/#demo)** (lưu theo Cách A qua `background` + `textColor`, không đổi schema đồng bộ/backup):
  - **Giấy Giản Dị (`paper`):** nền `#faf7f2`, chữ `#2a241e`, viền/chrome `#eae2d3`, nhấn ấm `#92400e`.
  - **Vàng Cổ Điển (`sepia`):** nền `#f4ecd8`, chữ `#3e3427`, viền/chrome `#e4d6bc`, nhấn cổ điển `#78350f` (active `#edd9ba` / `#4a341b`).
- Thước đọc tập trung (Reading Ruler như Readest/Book's Story) — dễ vướng highlight `.speaking` của TTS và khó vẽ xuyên iframe EPUB.
- Đánh dấu trang (Bookmarks tab), thống kê thời gian đọc (Anx `reading_time`), tìm kiếm toàn văn trong bộ nhớ offline (Legado), phím âm lượng lật trang.

### Loại bỏ dứt khoát
- Quảng cáo, xu/VIP, bình luận/mạng xã hội, đăng nhập bắt buộc, nguồn truyện online / tự đổi nguồn (Legado — trái nguyên tắc local-first chỉ nhập truyện được chọn), đóng gói font **`Bookerly.ttf`** (vấn đề bản quyền Amazon → giữ **`Literata` / `Lora`** mã nguồn mở OFL đang có sẵn), Web Speech fallback, khung chat AI rời ngoài luồng dịch chương, cài UI kit nặng (`MUI`, `Ionic`, `Tailwind`).

---

## 2. Hệ thống Token & Kế hoạch gỡ xung đột CSS 3 tầng

### 2.1 Nguyên nhân xung đột hiện tại
[`main.tsx`](../src/main.tsx) nạp theo thứ tự: `reader-fonts.css` → [`style.css`](../src/shared/styles/style.css) → [`stv-layout.css`](../src/features/reader/styles/stv-layout.css) → `convert-panel.css` → [`library.css`](../src/features/library/styles/library.css) → [`ui-theme.css`](../src/shared/styles/ui-theme.css). Lớp `stv-layout.css` ghi đè `:root` sang `Arial` / `#337ab7` / `border-radius: 3px`, khiến `ui-theme.css` phải viết hơn 150 dòng `:root[data-ui-theme]` để đè ngược lại.

### 2.2 Bộ Token giao diện App (`--ui-*`)
Giữ hầu hết bảng màu tốt hiện có, **sửa 1 lỗi tương phản WCAG AA đã phát hiện ở theme Giấy**: màu nhấn `#51663d` trên nền `#e5d2b3` chỉ đạt **4.28:1** (chưa đạt ngưỡng chữ thường 4.5:1) → chỉnh sang **`#475a34` (5.11:1)**.

| Token | Trắng | Giấy | Tối | Mục đích |
|---|---|---|---|---|
| `--ui-page` | `#f5f7f4` | `#e5d2b3` (+ grain) | `#131916` | Nền trang chính |
| `--ui-surface` | `#ffffff` | `#f7ead3` | `#202923` | Thẻ sách, panel |
| `--ui-surface-raised` *(mới)* | `#ffffff` | `#fbf3e3` | `#26302a` | Bottom Nav, Bottom Sheet, Popover |
| `--ui-text` | `#26392e` | `#403523` | `#e5ede3` | Chữ chính |
| `--ui-muted` | `#526450` | `#685a41` | `#acb9a9` | Chữ phụ |
| `--ui-accent` | `#396249` | **`#475a34`** *(cũ `#51663d`)* | `#a3c6a1` | Màu nhấn, liên kết, nút chính |
| `--ui-accent-ink` | `#ffffff` | `#fffdf5` | `#132217` | Chữ trên nút chính |
| `--ui-accent-container` / `--ui-on-accent-container` *(mới)* | `#d6e8d6` / `#1d3a27` | `#dfe5c8` / `#2f3d22` | `#2f4733` / `#cfe6cc` | Viên thuốc active trên Bottom Nav, nút tonal |
| `--ui-scrim` | `#14291f99` | `#30271999` | `#000000b3` | Nền mờ sau modal sheet |

**Thang bo góc, bóng, z-index, breakpoint:**
- **Bo góc:** `--r-xs: 4px`, `--r-sm: 8px` *(thay cho 3px STV)*, `--r-md: 12px`, `--r-lg: 16px`, `--r-sheet: 20px 20px 0 0`, `--r-pill: 999px`.
- **Z-index thống nhất:** `--z-chrome: 30` · `--z-status-lane: 32` · `--z-nav: 40` · `--z-ptr: 45` · `--z-scrim: 60` · `--z-sheet: 61` · `--z-text-actions: 82` · `--z-word-popup: 85` · `--z-toast: 90` · `--z-worker: 95` (hạ `.book-action-overlay` từ `1200` xuống `--z-scrim`).
- **Breakpoint chuẩn hóa:** chỉ dùng **`400px` / `768px` / `1140px`** (thay cho 380, 600, 620, 700, 760 rải rác hiện nay).

### 2.3 Bộ Token nền trang đọc (`--rd-*`)

| Nền đọc | Lưu thành | `--rd-bg` | `--rd-ink` | `--rd-chrome` | Highlight đang đọc `.speaking` |
|---|---|---|---|---|---|
| **Trắng** | `theme: 'light'` | `#ffffff` | `#222222` | `#f4f6f3` | `#fff0a6` / chữ `#202020` |
| **Giấy ngà** | `theme: 'sepia'` *(giữ ấm/vân)* | `paperBackground(warmth)` | `#3b3226` | `#ebdfc8` | `#f1dc9a` / chữ `#202020` |
| **Xanh dịu mắt** | *xem §5 (mục 1)* | `#d5e8d4` | `#1f3326` | `#c8ddc7` | `#f4e7a1` / chữ `#202020` |
| **Tối dịu** | `theme: 'dark'` | **`#161b19`** *(E2E khóa)* | `#cbd1c8` | `#1f2622` | `#3d3920` / chữ `#f1e6b0` *(hết chói vàng `#ffff00`)* |
| **Đen OLED** | *xem §5 (mục 1)* | `#000000` | `#b8bdb8` *(tránh quầng sáng)* | `#121412` | `#2e2b14` / chữ `#eadfa6` |

> **Hai cách lưu 2 nền mới (§5 cần chốt):** **Cách A (khuyên dùng, không đổi DB/sync)** là biến nút tròn *Xanh dịu mắt* và *Đen OLED* thành preset ghi trực tiếp vào 2 trường `background` + `textColor` sẵn có (`light + #d5e8d4/#1f3326` và `dark + #000000/#b8bdb8`). **Cách B** là thêm trường/ID mới vào schema, phải sửa cả `shared-state-sync` và backup.

### 2.4 Lộ trình gỡ STV (`T0 → T3`) & 8 ràng buộc E2E khóa cứng
- **`T0`:** Tạo `shared/styles/tokens.css`, ánh xạ `.reader { --paper: var(--rd-bg); --ink: var(--rd-ink); --muted: var(--rd-muted); }` để giữ nguyên các consumer cũ.
- **`T1`:** Xóa `:root { font-family: Arial; --green: #337ab7 }` và `button { border-radius: 3px }` ở [`stv-layout.css:21-22`](../src/features/reader/styles/stv-layout.css#L21-L22) (không có E2E nào assert `#337ab7` hay `border-radius: 3px`); thay mọi `#337ab7` bằng `var(--ui-accent)` (giữ nguyên lựa chọn font chữ *Arial* của người dùng trong danh sách font đọc).
- **`T2`:** Tách [`stv-layout.css`](../src/features/reader/styles/stv-layout.css) thành `reader-chrome.css`, `reader-sheet.css`, `ai-panel.css`; chuyển quy tắc `.book-card` sang [`library.css`](../src/features/library/styles/library.css); bỏ CSS landing chết (`.hero`, `.art-*`).
- **`T3`:** Gọn dần khối `:root[data-ui-theme]` khi component đã ăn trực tiếp `--ui-*`, **nhưng bắt buộc giữ thuộc tính `data-ui-theme`**.

**Các giá trị & tên truy cập đang bị E2E kiểm tra cứng:**
- `.stv-word-popup`: rộng `256px`, nền `rgb(23, 162, 184)` (`#17a2b8`), nhãn `rgb(0, 128, 0)`, nút áp dụng nền trắng (`reader-word-popup.spec.ts:27-29`). *(Lưu ý: chữ trắng trên `#17a2b8` chỉ đạt **3.04:1**, thiếu AA — có đề xuất chỉnh sang `#0e6b7a` ở §5).*
- `.ai-trigger[data-prewarm=ready]` nền `rgb(22, 101, 52)` (`#166534`).
- EPUB `html` nền tối `rgb(22, 27, 25)` (`#161b19`) và trong suốt khi dùng vân giấy `.reader[data-paper-grain]`.
- `.prose` không bị thêm padding/chiều rộng bởi thanh công cụ (`reader-preset.spec.ts`, `stv-ui.spec.ts`).
- `.book-card .book-detail h3` cỡ `18px` / `20px` (`shelf-title-readability.spec.ts:16`).
- Tên nút Playwright (`getByRole`): `"Bản gốc"`, `"Convert"`, `"Dịch AI"`, `"Đọc tiếp"`, `"Đọc từ đầu"`, `"Tùy chỉnh prompt và model"`, `"Nghe truyện nhanh"`, `"Cài đặt đọc truyện"`, `"Chương trước nhanh"`, `"Chương sau nhanh"`, `"Dừng đọc nhanh"`, `"Tủ sách"`, `"Dịch tạm"`, `"Cài đặt"`, `"Tìm chương"`, kèm `#reader-prewarm-status`, `#reader-settings`, `section.reader-panel[role=dialog]`.

---

## 3. Bố cục từng màn hình (Mobile App First + Desktop)

### 3.1 App Shell
- **`<= 768px` (Android APK & Mobile Web):** `.sidebar` trở thành thanh tiêu đề `56px` ở đỉnh; giữ nguyên DOM `<nav aria-label="Điều hướng chính">` trong [`App.tsx`](../src/App.tsx) nhưng đưa xuống đáy bằng CSS (`position: fixed; bottom: 0; height: calc(64px + var(--safe-b))`), 3 nút **Tủ sách · Dịch tạm · Cài đặt** có SVG `24px` + nhãn `12px` + pill active `64×32`. **Ẩn Bottom Nav** khi mở `StoryDetail` (nhường chỗ cho `BookBottomBar`), khi bàn phím mở (`html[data-ime-open]`), và trong `Reader`.
- **`> 768px` (Desktop):** giữ thanh điều hướng ngang trên cùng `max-width: 1140px`.

### 3.2 Tủ sách & Phân cấp Album → Series
- Thứ tự màn hình: `1. RecentReadCard (nếu đã có tiến độ)` → `2. Thanh tìm kiếm/sắp xếp/chế độ xem` → `3. Album tác giả` → `4. Truyện lẻ`.
- **`RecentReadCard`:** thẻ `NavigationLink` mở thẳng chương đang đọc (`56×75` bìa, tên 2 dòng, `Chương N · ...`, thanh tiến độ `4px` + `%`). **Bất biến bảo mật:** không bao giờ trộn sách của `/phong-toi` lên thẻ của Tủ sách ngoài và ngược lại.
- **Bảo toàn phân cấp:** Album tác giả (avatar tròn `48px` + *"N series · M truyện"*) mở vào thấy breadcrumb + các **Series con xếp lồng bên trong** (`.series-preview-shelf`), tuyệt đối không làm phẳng Series ra ngang hàng Album cha.
- Trên điện thoại đặt mặc định chế độ xem **Danh sách (`list`)**; menu `⋯` mở Bottom Sheet từ ngưỡng `<= 768px` thay vì `600px`.

### 3.3 Chi tiết truyện (`StoryDetail`)
- Header: bìa `96×128`, tên truyện + tên gốc, đường dẫn `Album › Series`, chip *"N chương · Đang đọc Ch. X · Offline Y/N"*, thông tin chi tiết thu gọn `<details>`.
- **Sticky `BookBottomBar` (`<= 768px`):** áp dụng `position: sticky; bottom: 0` lên chính `.story-read-actions` sẵn có (chứa *"Đọc tiếp"*, phụ đề nhỏ `<small aria-hidden>Ch. 120</small>`, *"Đọc từ đầu"* và nút mở bảng *Tải offline 100 chương*) — không nhân đôi link để tránh lỗi strict mode khi test.
- **Mục lục (`TOC`):** thêm nút đảo thứ tự `aria-pressed` (*Mới nhất trước*) bằng `<ol reversed>` (lưu preference vào `localStorage`), nút *"Đến chương đang đọc"*, `font-size: 16px` cho ô tìm kiếm để Android WebView không tự zoom, `content-visibility: auto` trên các dòng, và badge `AI` / `♪` trên 60 dòng đang hiển thị (P1).

### 3.4 Trình đọc (`Reader`) & Hệ thống Bottom Sheet
- **Thanh trên (`Top Bar` 56px + hàng mode 40px ở `<=400px`, z30):** `← Tủ sách | Tên truyện / Tên chương (chạm mở Mục lục) | ⋯`, hàng chọn `Bản gốc | Convert | Dịch AI`, kèm **viền tiến độ cuộn `2px`** ở cạnh đáy thanh trên.
- **Thanh dưới (`Bottom Bar` 112px + safe-b, z30):** hàng 1 là **thanh tua chương nhanh** (`‹ ━━●━━ Ch.120/1.234 ›`); hàng 2 là 5 nút `Mục lục`, `Nghe`, `Aa`, `AI ✓`, `Name ✎`. Ẩn/hiện mượt bằng `transform` (`chromeVisible`) để `.prose` đứng yên tuyệt đối.
- **Bottom Sheets (`<=768px` dùng lại `section#reader-{kind}.reader-panel[role=dialog]`):**
  - `TOC` (modal + nền mờ, `max-height: 85dvh`): tìm kiếm, đảo chiều, ghim vị trí đang đọc.
  - **`Aa` (không modal, KHÔNG che nền mờ, `45dvh`):** người dùng thấy ngay trang chữ thay đổi trực tiếp bên trên! Gồm 5 vòng chọn nền (`48px`), nút `− / +` cỡ chữ & giãn dòng (`48px`), chip font chữ hiển thị đúng font (`Literata`, `Lora`, `Palatino`…) + đoạn `"Văn bản mẫu"` tiếng Việt, độ rộng/căn lề và mục *"Hiển thị nâng cao"* thu gọn.
  - **`TTS` (không modal, `50dvh`):** Play/Pause, giọng đọc, tốc độ chip `0.8x / 1x / 1.2x / 1.5x`, tự qua chương, Sleep Timer (P1), `Volume Booster`; thu gọn khi đang phát thành **mini-player `56px`** nằm ngay trên thanh đáy.
  - **`AI` (`60dvh`)**, **`Name` (`92dvh` giới hạn theo `visualViewport`)**, **`Help` (`70dvh`)**.
- Trên **Desktop (`> 768px`)**, các sheet tự chuyển thành Popover gọn neo ngay cạnh nút mở trên thanh công cụ thay cho hộp `right: 65px; bottom: 80px`.

---

## 4. Các rủi ro kỹ thuật & Bất biến riêng của Thư Phòng

1. **`AndroidPullToRefresh` xung đột Sheet & Reader:** Hiện `AndroidPullToRefresh` lắng nghe `touchstart`/`touchmove` toàn cục ở `App.tsx`, nên vuốt xuống trên `.book-action-sheet`, `.stv-word-popup`, `.bg-activity-card` hay vuốt đóng Bottom Sheet khi list ở `scrollTop === 0` sẽ tải lại WebView! **Giải pháp bắt buộc:** thêm thuộc tính `[data-ptr-block]` cho mọi sheet/popup/nav/scrubber/banner, và **tắt PTR khi đang ở route Reader** (vẫn giữ khóa khi AI/Offline đang chạy nền).
2. **`EpubFrame` (iframe `srcdoc` sandbox):** CSS ngoài không đi vào được iframe; mọi preset màu nền phải gửi qua `EpubAppearance`. Chạm bên trong iframe cũng không lọt ra ngoài được — cần chọn mở rộng `postMessage` (`type: 'tap'` kiểm tra nonce) hoặc ở EPUB bật thanh bằng cuộn lên / chạm lề ngoài khung iframe.
3. **Xung đột chạm `WordPopup` vs bật/tắt thanh Reader:** Dùng 1 delegated click handler duy nhất trên `.reader` — bỏ qua nếu chạm trúng `.word-token`, nút, link, ô nhập, popup, hoặc đang bôi đen chữ (`pickedText`), hoặc cú chạm vừa dùng để đóng `WordPopup`. Ở `Bản gốc` chạm cả vùng giữa để bật/tắt thanh; ở `Convert`/`AI` chạm khoảng hở giữa đoạn/lề ngoài từ hoặc cuộn nhẹ lên để hiện thanh.
4. **Gộp `BackgroundActivityBanner` và `.reader-status-stack`:** Cả hai đang cố định góc dưới trái (z12 vs z16) và đè lên nhau. Gộp thành **1 `Status Lane` (`z32`)** nằm ngay trên Bottom Bar (`bottom: calc(var(--reader-bottom-h) * var(--chrome-shown) + var(--safe-b) + 8px)`), tự thu gọn thành pill `6px` khi mở sheet.
5. **Capacitor `7.6.10`, Bàn phím Android & Nút Back vật lý:** WebView hiện chưa có `@capacitor/keyboard` và không co `dvh` khi mở bàn phím (`resizes-visual`), dễ che ô sửa Name / tìm chương / prompt AI ở đáy sheet. Cần thêm `interactive-widget=resizes-content` trong `index.html` hoặc giới hạn chiều cao sheet theo `visualViewport.height`; giữ mọi ô nhập `>= 16px`; ưu tiên nút Back đóng theo thứ tự: Sheet → WordPopup → Chrome/Focus → Quay lại trang trước. Kiểm tra cả điều hướng cử chỉ lẫn 3 nút và Android font scale `1.3x`.

---

## 5. Quyết định đã chốt & Trạng thái triển khai (26/11/2026)

1. **2 nền đọc mới (*Xanh dịu mắt* `#d5e8d4`/`#1f3326`, *Đen OLED* `#000000`/`#b8bdb8`):** đã triển khai theo **Phương án A** trong [`ReaderTools.tsx`](../src/features/reader/components/ReaderTools.tsx) và [`Reader.tsx`](../src/features/reader/components/Reader.tsx) — ghi trực tiếp vào trường `theme` + `background` + `textColor` hiện hành, kèm `data-canvas-preset="sage|oled"` cho thanh công cụ và highlight TTS thích ứng (**0 đổi schema/sync/backup**).
2. **Màu `WordPopup` STV (`.stv-word-popup`):** giữ nguyên `#17a2b8` / rộng `256px` và tách khỏi selector phủ bề mặt trong [`ui-theme.css`](../src/shared/styles/ui-theme.css) để bảo toàn 100% tương thích STV và `reader-word-popup.spec.ts` (`16/16` đạt).
3. **Màu nhấn theme Giấy (`sepia`):** đã nâng từ `#51663d` (`4.28:1`) lên **`#475a34`** (`5.11:1`, đạt chuẩn WCAG AA) trong [`tokens.css`](../src/shared/styles/tokens.css), đồng bộ `meta[name="theme-color"]` theo chủ đề trong [`ui-theme.ts`](../src/shared/ui-theme.ts).
4. **Loại bỏ dứt khoát:** không đóng gói `Bookerly.ttf` (giữ `Literata`/`Lora` OFL sẵn có) và không thêm cử chỉ kéo mép chuyển chương; khóa `AndroidPullToRefresh` trong Reader và trên mọi sheet/popup/thanh đáy qua `[data-ptr-block]`.

### Bằng chứng nghiệm thu & Phát hành
- **Unit & Build:** Vitest tập trung `63/63` đạt (`app-release`, `numeric-reader-route`, `offline-preload`, `reader-route`, `ui-theme-independent-review`); `npm.cmd run build` (`VITE_TTS_GATEWAY=capcut-v2`) đạt (`index-C7Rluj_Q.js`, `index-DFVIBLp2.css`).
- **E2E (`chromium` Desktop + `android-layout` Pixel 7):** `ui-theme.spec.ts` (`8/8`), `reader-preset.spec.ts` (`6/6`, kiểm `320×524` không tràn ngang), `reader-word-popup.spec.ts` (`16/16`), `offline-preload.spec.ts` (`4/4`), cùng kịch bản tổng hợp thiết kế mới (`2/2`: Bottom Nav, `RecentReadCard` tách biệt `/phong-toi`, `StoryDetail` đảo chiều mục lục + `BookBottomBar` + nhãn `AI`/`♪`, 5 nền đọc Path A, hẹn giờ tắt nghe sách `15p/30p/60p/Hết chương`, chạm ẩn/hiện thanh đáy an toàn).
- **Production & OTA:** Cloudflare Pages **`d72c75d3`** (`https://thu-phong-private.pages.dev`, rollback `843bf787`) và Android OTA **`v0.3.2`** (`bundleId=0.3.2-20261126`, `minNativeVersionCode=3`, `1.980.935` byte, SHA-256 `9f672b2c20831aa4f81349502040e09a9a77f13b76db0f25e69def0629136ce6`). Đã xác minh live HTML + `/api/app/update` HTTP 200 + `HEAD` OTA khớp SHA-256/byte và smoke Playwright cô lập cloud trên production (`exit 0`).
- **Giới hạn thực tế:** Kiểm tra bố cục di động và thao tác chạm thực hiện qua mô phỏng Playwright Pixel 7 / `320×524`; chưa kiểm trực tiếp cảm giác vuốt và bàn phím ảo trên điện thoại Android vật lý trong lượt này.

---

## 6. Tách bề mặt App vs Web, Bộ Font OFL, Dọn CSS T2–T3 & Highlight TTS (27/11/2026)

### 6.1 Tách bề mặt App vs Web, Slot Pattern & Back Stack
- **Nhận diện & Bootstrap bề mặt ([`surface.ts`](../src/shared/surface/surface.ts), [`SurfaceContext.tsx`](../src/shared/surface/SurfaceContext.tsx), [`main.tsx`](../src/main.tsx)):** `bootstrapSurface()` chạy đồng bộ trước `ReactDOM.createRoot()` để gắn `data-surface="app"|"web"` lên `document.documentElement` (tránh FOUC), đồng thời nạp [`surface-shell.css`](../src/shared/styles/surface-shell.css) và [`surface-reader.css`](../src/shared/styles/surface-reader.css). Quy tắc: `'app'` khi chạy Capacitor native (`Capacitor.isNativePlatform()` / `isAndroidApp`) HOẶC viewport `< 900px` (`matchMedia('(max-width: 899px)')`) HOẶC `(pointer: coarse) and (max-width: 1024px)`; ngược lại `'web'`.
- **Khung App Shell, Tủ sách, Phòng tối & điều hướng ([`AppShellLayout.tsx`](../src/shared/surface/AppShellLayout.tsx), [`AdaptivePanel.tsx`](../src/shared/surface/AdaptivePanel.tsx), [`SettingsNav.tsx`](../src/features/settings/components/SettingsNav.tsx), [`RecentReadsShelf.tsx`](../src/features/library/components/RecentReadsShelf.tsx), [`AlbumShelf.tsx`](../src/features/library/components/AlbumShelf.tsx), [`AlbumLinks.tsx`](../src/features/library/components/AlbumLinks.tsx)):**
  - Giữ `<button type="button">` cho cả 3 mục trong `<nav aria-label="Điều hướng chính">` (`Tủ sách`, `Dịch tạm`, `Cài đặt`), `App` dùng thanh đáy còn `Web` dùng rail trái co giãn.
  - `AdaptivePanel` thống nhất trình bày Sheet từ đáy (`data-ptr-block="true"`, giới hạn theo `visualViewport`) trên `app` vs Docked Pane ghim/co giãn (`280–720px`) trên `web`.
  - `SettingsNav` thay `<select aria-label="Nhóm cài đặt">` bằng `<nav aria-label="Nhóm cài đặt">` (App: menu 1 cột / subpage kèm nút `← Cài đặt`; Web: Master-Detail 2 cột).
  - Trang chủ (`/`) dùng `RecentReadsShelf` (tối đa 4 truyện ngoài Album, cách ly hoàn toàn `/phong-toi`); **Phòng tối** (`/phong-toi` & bên trong Album) bỏ hoàn toàn thanh cây trái để dành toàn bộ chiều rộng cho `.dark-album-hero`, `.library-toolbar` thống nhất ở đầu mọi Album và lưới Series `auto-fit` (bảo toàn cây `Album → Series → Truyện → Chương`). [`BookActions.tsx`](../src/features/library/components/BookActions.tsx) ăn portal selector `:root[data-ui-theme][data-surface="app"|"web"]` trên `document.body`; [`AndroidPullToRefresh.tsx`](../src/features/app-update/components/AndroidPullToRefresh.tsx) chỉ bật ở `route.kind === 'library' && !detail` (tắt ở `/dich-tam`, `StoryDetail`, `Reader`); [`TemporaryTranslation.tsx`](../src/features/names-convert/components/TemporaryTranslation.tsx) dùng 2 tab mobile (`Nguồn & Name` / `Đọc kết quả`).
- **Back Stack LIFO ([`back-stack.ts`](../src/core/back-stack.ts)):** Bổ sung mức ưu tiên `CHROME: 5` và `SETTINGS_SUBPAGE: 15` (`MODAL=40 → WORD_POPUP=30 → PANEL=20 → SETTINGS_SUBPAGE=15 → SELECTION=10 → CHROME=5`), kèm xử lý phím `Escape` trên Desktop (`surface === 'web'`, bỏ qua `CHROME` khi focus đang ở ô nhập liệu).
- **Reader Slot Pattern & WordPopup ([`ReaderLayout.tsx`](../src/features/reader/components/ReaderLayout.tsx), [`ReaderAppChrome.tsx`](../src/features/reader/components/ReaderAppChrome.tsx), [`ReaderWebChrome.tsx`](../src/features/reader/components/ReaderWebChrome.tsx), [`useReaderActions.ts`](../src/features/reader/hooks/useReaderActions.ts), [`useReaderHotkeys.ts`](../src/features/reader/hooks/useReaderHotkeys.ts), [`WordPopup.tsx`](../src/features/reader/components/WordPopup.tsx)):**
  - `ReaderLayout` giữ cố định 1 `<div className="reader-layout" data-surface={surface}><div className="reader-canvas">{proseOrEpub}</div>...</div>` và chỉ swap `ReaderAppChrome` vs `ReaderWebChrome`, đảm bảo `<EpubFrame>` / `<ReaderProse>` không bị unmount khi đổi chrome hay bề mặt; phím tắt Reader chỉ gắn khi `surface === 'web'`.
  - `WordPopup` tách theo `isApp`: `app` render `WordBottomSheet` (`data-surface="app"`, `data-ptr-block="true"`, ăn token `--ui-*`, nút header/hành động `>= 44px`, nút footer `>= 48px`, cao `<= 45dvh`); `web` giữ `.stv-word-popup` (`256px`, `#17a2b8`, nhãn `#008000`, nút trắng).

### 6.2 Bộ Font OFL offline, Dọn CSS T2–T3 & Highlight TTS mặc định
- **Font OFL Cặp 2 ([`src/assets/fonts/`](../src/assets/fonts/), [`reader-fonts.css`](../src/shared/styles/reader-fonts.css), [`tokens.css`](../src/shared/styles/tokens.css), [`style.css`](../src/shared/styles/style.css)):** Giữ **Lora** (`normal`/`italic`, `latin`/`latin-ext`/`vietnamese`) cho `--font-display` (`H1`/Bìa) và **Literata** cho trang đọc; đóng gói cục bộ **Be Vietnam Pro** (OFL 1.1, weights `400`/`500`/`600`, subset `latin` + `vietnamese`, 6 file `.woff2`) với `unicode-range`, `font-display: swap; font-synthesis-weight: none` cho `--font-ui`. Bỏ `Inter`, bỏ `Georgia, "Times New Roman", serif` ở `h1`, bỏ dead landing CSS (`.hero`, `.art-*`).
- **Dọn CSS T2–T3 ([`stv-layout.css`](../src/features/reader/styles/stv-layout.css), [`library.css`](../src/features/library/styles/library.css), [`ui-theme.css`](../src/shared/styles/ui-theme.css)):** Chuyển `.book-card`/`.cover`/`.book-detail`/`.album-card-*` sang `library.css` và sửa lỗi specificity cỡ chữ tiêu đề sách bằng `--card-title-size` (`20px` desktop, `18px` tại `<= 768px` và `[data-surface="app"]`). Quy đổi toàn bộ màu cứng trong `stv-layout.css` (`.ai-warning`, `.ai-error`, `.ai-result-text`, `.ai-job-summary`, `.ai-settings-editor`, `.btn-danger`, `.toc-reading`, bỏ `#7161c9`/`#282a32`) sang `--ui-*`/`--rd-*`; gọn `ui-theme.css` trong khi giữ nguyên `data-ui-theme`, `.ai-trigger[data-prewarm=ready]` (`#166534`) và EPUB dark `#161b19`.
- **R3 Highlight TTS & Font mặc định ([`domain.ts`](../src/core/domain.ts), [`shared-state-schema.ts`](../src/features/sync-cloud/services/shared-state-schema.ts), [`ReaderProse.tsx`](../src/features/reader/components/ReaderProse.tsx), [`NameImageText.tsx`](../src/features/names-convert/components/NameImageText.tsx), [`epub-render.ts`](../src/features/import-export/services/epub-render.ts), [`Reader.tsx`](../src/features/reader/components/Reader.tsx)):** Đặt `defaults.font = 'literata'` và `defaults.highlightColor = ''` (tự động ăn `--rd-speaking-bg`/`--rd-speaking-ink` theo 5 nền đọc, truyền fallback hex hợp lệ vào `<input type="color">` khi rỗng); gỡ `style={{background:'transparent'}}` đè `.prose .speaking` trong `ReaderProse.tsx` và đồng bộ `NameImageText.tsx`, `epub-render.ts`, `Reader.tsx`.

### 6.3 Bằng chứng nghiệm thu, Phát hành & Giới hạn thực tế (27/11/2026 — Bản hợp nhất cuối)
- **Dọn tích hợp & Tĩnh:** Đã gỡ tệp mồ côi `AlbumTreeSidebar.tsx`, prop `albumSidebar` thừa ở `AppShellLayout.tsx`, 158 dòng `.album-tree-*` chết và 4 lỗi selector CSS tích hợp (portal `BookActions`, `@media(max-width:768px)`/`600px` đè Web override, độ ưu tiên màu `.ai-trigger[data-prewarm=ready|loading|waiting]`, `.reader-layout[data-chrome="hidden"]`, và ngoại lệ `.word-bottom-sheet *` trong `/dich-tam`). `npm.cmd run build` (`VITE_TTS_GATEWAY=capcut-v2`) đạt exit 0 (`index-s4LDUGGj.js`, `index-DqOo5Dhw.css`; `dist/sw.js` đủ `18` `.woff2` và các chunk lazy). `impeccable.cmd detect --json --changed` còn 1 cảnh báo cố ý duy nhất tại `word-popup.css:2` (`font-family:Arial` cho `.stv-word-popup` Desktop Web).
- **Unit & E2E hợp nhất:** `11/11` file unit trọng tâm đạt **`74/74`** (`pwa-shell`, `surface`, `back-stack`, `android-back-stack`, `reader-prose-memo`, `tts-cursor`, `ui-theme-independent-review`, `app-release`, `recent-reads`, `cloud-budget-reclaim`, `cloud-originals-native` Workerd R2+D1); **`17/17` E2E spec** trên cả `chromium` (`1280px`) và `android-layout` (Pixel 7) đạt **`118 passed, 0 failed, 6 skipped`** (6 ca `epub.spec.ts` cần fixture ngoài).
- **Production Pages, Android OTA & Smoke:** Deploy Cloudflare Pages **`1597b01b`** (`https://thu-phong-private.pages.dev`, rollback **`352bc981`**) và phát hành Android OTA **`v0.5.2`** (`0.5.2-20261126`, `minNativeVersionCode=5`, **`2.154.961` byte**, **`81` mục ZIP** `< 500`, `18` `.woff2`, SHA-256 `c4b142e99bc849ef76bb8a00434ea5592cc16f19418f569e8484f2f68e2a5384`). Live `GET /api/app/update` HTTP 200 (giữ `apk versionCode=5`), `HEAD` OTA khớp `2.154.961` byte & `X-Content-SHA256`, `OPTIONS` origin lạ trả `403`. Smoke production cô lập cloud (`smoke-prod.mjs` via `msedge`, exit 0) xác nhận Desktop `1280×800` (`data-surface="web"`, `BookActions` popover `280px`) và Pixel 7 `412×915` (`data-surface="app"`, `BookActions` bottom sheet `412px`), `RecentReadsShelf` cách ly `/phong-toi`, Phòng tối `.dark-album-hero` không tràn ngang, `SettingsNav`, `/dich-tam`, `StoryDetail`, `Reader` 3 theme `Trắng`/`Giấy`/`Tối`, `.prose` `19px`/`760px`, nạp đủ `Be Vietnam Pro` + `Lora` + `Literata`, `pageErrors=0`, `failedAssets=0`, `externalRequests=0`.
- **Giới hạn thực tế:** Bố cục/chạm di động và OTA được kiểm qua Playwright Pixel 7 (`android-layout` / `msedge`) và endpoint HTTP thật; chưa kiểm trực tiếp nạp OTA `0.5.2-20261127`, bàn phím ảo và cử chỉ chạm trên điện thoại Android vật lý; 6 ca `epub.spec.ts` phụ thuộc fixture ngoài bị skip.

---

## 7. Chuẩn hóa thang chữ & mật độ Web vs App (27/11/2026)

### 7.1 Cơ sở đối chiếu thực tế
Đối chiếu trực tiếp CSS/mã nguồn thật từ **Kakuyomu** (`kakuyomu.jp` — `--fontSize-m: 14px`, `titleSmall: 14px`, `titleMedium: 16px`, `titleLarge: 22px`, `headlineSmall: 24px`, `Button medium: 12.6px`), **Readest** (`readest/readest` — `HeaderBar` `44px`, nút `32×32px`, thẻ Grid `12px` / List `16px`, thanh tìm kiếm `28px` Desktop vs `36px` Mobile), **SangTacViet** (`main.css` — nền `14px`, tiêu đề tìm kiếm `14px`, meta `12px`), **AO3** (`otwarchive` — `body 14px`, thẻ `16px`, mục `18px`), **Wattpad** (`tokens.css` — `12/14/16/18/22/32px`) và **Calibre-Web** (`body 13px`, thẻ `15px`, meta `12px`).

### 7.2 Quy chuẩn Token & Bù trừ quang học (`tokens.css`)
- **Nguyên tắc:** Giữ nguyên vùng chạm & cỡ chữ dễ bấm trên `data-surface="app"` (`>= 44–48px`, tiêu đề thẻ `18px`), nhưng **siết thang chữ & mật độ con trỏ chuột trên `data-surface="web"`** để bù x-height lớn (~`0.53–0.54`) của `Be Vietnam Pro` / `Lora` / `Literata` và tách bạch Chrome điều hành khỏi trang đọc `.prose`.
- **Bộ Token chuẩn ([`tokens.css`](../src/shared/styles/tokens.css)):**
  - `App` mặc định: `--fs-page: 25px`, `--fs-detail: 22px`, `--fs-section: 18px`, `--fs-card-title: 18px`, `--fs-body: 15px`, `--fs-ui: 14px`, `--fs-control: 13.5px`, `--fs-meta: 12px`, `--fs-micro: 11px`, `--ctrl-h: 44px`, `--ctrl-h-sm: 40px`, `--ctrl-h-lg: 48px`, `--toc-row-h: 50px`.
  - `Web` (`:root[data-surface="web"]`): `--fs-page: 22px`, `--fs-detail: 22px`, `--fs-section: 16.5px`, `--fs-card-title: 15px`, `--fs-body: 13.5px`, `--fs-ui: 13.5px`, `--fs-control: 13px`, `--fs-meta: 12px`, `--fs-micro: 11px`, `--ctrl-h: 34px`, `--ctrl-h-sm: 30px`, `--ctrl-h-lg: 38px`, `--toc-row-h: 38px`.
- **Phạm vi bảo toàn:** Giữ nguyên `:root { font-size: 15px }` (không phá các giá trị `rem` / `@container (min-width: 48rem)`), giữ nguyên `defaults.fontSize = 19` của `.prose` (người dùng tự chỉnh trong `Aa`, bảo toàn `reader-preset.spec.ts`), giữ nguyên `.stv-word-popup` (`256px`, `#17a2b8`), giữ nguyên 3 theme `Trắng`/`Giấy`/`Tối` và 5 nền đọc. Cập nhật [`shelf-title-readability.spec.ts:16`](../e2e/shelf-title-readability.spec.ts#L16) theo cỡ chữ mới (`18px` App / `15px` Web).
- **Bằng chứng & Phát hành (27/11/2026):** `impeccable detect --scope type` `0` cảnh báo; `npm.cmd run build` (`VITE_TTS_GATEWAY=capcut-v2`) đạt (`index-BjpohL0L.css`, `index-Dn-AL-G0.js`); unit `15/15`; E2E `40/40` trên `chromium` + `android-layout`; deploy Cloudflare Pages **`d525aba3`** (rollback `1b4e7b4d`); smoke production cô lập cloud trên `https://thu-phong-private.pages.dev` đạt (Desktop `13.5px/15px/22px/34px/38px`, Mobile giữ nguyên `15px/18px/44–52px`, 3 theme `Trắng`/`Giấy`/`Tối`, `0` lỗi, `0` tràn ngang). Không đẩy OTA vì APK chạy `data-surface="app"` không đổi.
