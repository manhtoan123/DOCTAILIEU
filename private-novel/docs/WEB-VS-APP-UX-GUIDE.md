# Hướng dẫn thiết kế Web và App cho Thư Phòng

**v2.3 · 28/11/2026** · Chrome/Edge trên Windows, Chrome Android/PWA và APK Capacitor. STV17 được nhắc ở các thao tác nối tiện ích với Thư Phòng.

| Phiên bản | AI thực hiện | Đóng góp |
|---|---|---|
| v1.0 | Gemini 4 Carbon (Antigravity) | Tổng hợp sở thích từ các lượt sửa giao diện. |
| v2.0 | Gemini 4 Neon (Antigravity) | Đối chiếu mã nguồn, bổ sung bảng mẫu giao diện và checklist. |
| v2.1 | OpenAI Codex · GPT-6.2 Astra (`gpt-6.2-astra`), qua T3 Code | Hiệu đính quy tắc chọn bề mặt, hành vi đóng bảng và cuộn. Bổ sung tiêu chí nghiệm thu theo thao tác và nền tảng. |
| v2.2 | Anthropic · Claude Opus 5.5 (model được chọn trong T3 Code qua Antigravity) | Bản dở thêm thứ tự ưu tiên, cách đọc yêu cầu chỉnh giao diện và bài học hoàn tác `7528a045`. |
| v2.3 | **OpenAI Codex · GPT-6.2 Sol (`gpt-6.2-sol`), qua T3 Code** | Hoàn tất bản thẩm định. Hiệu đính bố cục khi Web hẹp hoặc App rộng, bổ sung tiêu chí nghiệm thu cho vùng chạm, focus và bàn phím. |

Để chọn mẫu cho một thay đổi, tìm việc người đọc cần làm trong [bảng chọn mẫu](#chon-mau). Gặp hai quy tắc mâu thuẫn, xem [thứ tự ưu tiên](#uu-tien). Nhận yêu cầu chỉnh qua ảnh hoặc chú thích, xem [cách đọc yêu cầu](#doc-yeu-cau). Để kiểm kết quả, chọn tình huống trong [bảng kiểm](#kiem-giao-dien). Kích thước trong tài liệu mô tả component hiện hành. Yêu cầu về dữ liệu và phát hành theo [quy tắc dự án](../../AGENTS.md).

## 1. Sáu ưu tiên từ phản hồi của người dùng

Sáu ưu tiên dưới đây dựa trên phản hồi của người dùng Thư Phòng trong các lượt chỉnh Tủ sách, Reader và STV17 tháng 11/2026. Mã 8 ký tự trong ngoặc chỉ bản triển khai Cloudflare Pages tương ứng. [Nhật ký dự án](../../HANDOFF-LOG.md) · [Đặc tả giao diện](UI-REDESIGN-SPEC.md)

1. **Dành mặt trang cho nội dung đang đọc.**
   - Dự án đã gỡ hộp tiến độ dịch (`1023417e`) và thẻ tải trước offline trên trang đọc (`c53c8ddd`). Cụm nút nổi cạnh phải mờ đi khi nghỉ và rút sang mép khi cuộn (`dffe254c`).
   - Hiển thị tiến độ trong công cụ tương ứng. Nếu cần người đọc can thiệp, cho biết việc gì đang chờ và đặt hành động ngay cạnh thông báo.
2. **Mở bảng là thấy thao tác chính.**
   - Những lần tinh gọn bảng Hiển thị, Nghe sách, Dịch AI và tra từ giúp các điều khiển chính vừa khung ở kích thước đã thử (`91f241b0`, `7bb00430`).
   - Đưa các lựa chọn thường dùng lên đầu bảng và thu gọn phần nâng cao. Khi tăng cỡ chữ, xoay ngang hoặc mở bàn phím, cho phép cuộn một vùng nội dung để vẫn bấm được nút cuối và nút đóng.
3. **Gỡ đúng thành phần thừa.**
   - Dự án đã xóa nút `Mặc định hiển thị` (`0d885d27`), liên kết quay lại trên thanh đọc Web (`3c34e2a0`), thanh dưới thứ hai trên điện thoại (`b6dcd554`), thanh tua chương dư (`7bb00430`) và khẩu hiệu lặp ở Cài đặt ([QUIET-UI.md](QUIET-UI.md)). Tải audio offline bị bỏ để dồn tài nguyên cho tải bản dịch AI (`346dc017`).
   - Gỡ đúng nút người dùng chỉ ra. Lượt `7528a045` đã dời liên kết quay lại vào menu `Công cụ` và gắn link lên tên truyện; người dùng yêu cầu hoàn tác vì chỉ muốn phần đó biến mất (`3c34e2a0`).
   - Khi rút gọn nhãn, giữ tên truy cập cho nút biểu tượng và thông tin người dùng cần để biết thao tác thành công hay cần xử lý lỗi.
4. **Giữ khác biệt giữa Lưới, Danh sách và Thu gọn.**
   - Khi màn hẹp làm Lưới và Danh sách cùng co về một cột ngang, người dùng yêu cầu sửa (`b4c7e5b6`). Lưới giữ bìa đứng 2–3 cột (`aspect-ratio: 3/4` khi vùng chứa `≤ 619px`), Danh sách là một cột ngang có mô tả và tiến độ, Thu gọn là dòng chữ mật độ cao.
   - Khi đổi chiều rộng, người dùng vẫn nhận ra chế độ vừa chọn qua hình dạng thẻ và lượng thông tin nhìn thấy.
5. **Giữ màu đọc dịu và đúng không gian thư viện.**
   - Màu tô câu đang nghe đi qua `color-mix` (`11%/22%` trên nền tối, `16%/32%` trên nền sáng), kể cả giá trị `#ffff00` đã lưu từ trước (`dffe254c`). Reader có thêm nền Xanh dịu và Đen OLED. Nút Hiển thị dùng biểu tượng bánh răng thay cho chữ `Aa`.
   - Thư phòng và Phòng tối là hai không gian riêng. Đổi tab hoặc mở lại ứng dụng không tự đưa người dùng về `/` (`11405cbf`).
6. **Phản hồi ngay khi chọn và tiếp tục đúng chỗ.**
   - Chọn model cố định đổi trạng thái ngay (`1b4e7b4d`). Tải trước offline bắt đầu ngay sau chuỗi chương đã dịch sẵn (`864e374a`). Chạm đúp sửa Name vẫn hoạt động khi chương đang dịch song song (`299a41f5`).

Với thiết kế mới, so sánh cùng một việc trên hai bề mặt. Khi đối chiếu nguồn và bản dịch, đo số lần phải đổi khung và xem có giữ được đoạn đang đọc hay không. Khi đang đọc hoặc nghe, kiểm số thao tác để tiếp tục, chỉnh nhanh hoặc dừng. Ưu tiên cách bố trí giúp hoàn thành việc đó với chỗ thực có.

<a id="uu-tien"></a>

### Khi các quy tắc xung đột

Áp dụng theo thứ tự dưới đây. Mục đứng trước thắng mục đứng sau.

1. **Dữ liệu và vị trí đọc.** Giữ phân cấp, dữ liệu đã lưu và vị trí đọc khi tinh gọn giao diện.
2. **Tiếp cận điều khiển.** Người dùng gọi, sử dụng và đóng được công cụ bằng các phương thức nhập phù hợp. Nút biểu tượng có tên truy cập. Khi bàn phím mở hoặc chữ lớn, bảng cho phép cuộn để tới thao tác cuối.
3. **Mặt trang đọc.** Dành chỗ cho nội dung chương. Gom thao tác thường dùng vào một thanh đọc chính.
4. **Tầm tay và chỗ làm việc.** App đưa thao tác thường dùng vào tầm ngón cái. Web hỗ trợ chuột, bàn phím và đặt hai phần cạnh nhau khi cần đối chiếu.
5. **Mật độ và hình thức.** Chọn token kích thước, khoảng cách và màu nhấn phù hợp với phần còn lại của màn hình.

Ở `≤ 360px`, thanh đọc App hiện hành dùng nút biểu tượng `38×38px` và ẩn tên chương trong bố cục thanh có đủ công cụ. Khi sửa thanh này, thử từng nút lúc chữ lớn và kiểm vùng chạm liền kề để phát hiện bấm nhầm. [CSS Reader](../src/shared/styles/surface-reader.css) · [Kích thước vùng bấm theo WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)

---

## 2. Chọn bề mặt và bố trí theo chỗ thực có

### 2.1 Thứ tự chọn Web hoặc App

`data-surface` chọn cách trình bày và tương tác. `data-platform` nhận các giá trị `web`, `pwa`, `android`. Một PWA trên màn rộng có thể dùng giao diện Web. Một cửa sổ Windows hẹp có thể dùng giao diện App trong khi người dùng vẫn thao tác bằng chuột. [Hàm chọn bề mặt và nền tảng](../src/shared/surface/surface.ts)

1. **Chọn bề mặt.** Lựa chọn **Web** hoặc **App** trong *Cài đặt → Giao diện → Bố cục giao diện* có ưu tiên cao nhất, kể cả trong APK. Với **Tự động**, môi trường native chọn App. Trình duyệt chọn App khi viewport `≤ 899px`, hoặc khi `pointer: coarse` và viewport `≤ 1024px`. Các trường hợp còn lại chọn Web. Ví dụ cùng rộng `920px`, máy dùng chuột chính xác chọn Web, máy có con trỏ chính dạng cảm ứng thô chọn App. [Kiểm thử quy tắc chọn bề mặt](../tests/surface.test.ts)
2. **Chia cột theo vùng chứa.** Tủ sách có thể hẹp đi khi rail mở dù cửa sổ giữ nguyên. Ở vùng đủ rộng (`48rem`), phần truyện vừa đọc nằm cạnh kệ chính. Ở vùng hẹp, CSS của lưới đổi số cột và giữ bìa đứng. [Bố cục Tủ sách](../src/features/library/styles/library.css)
3. **Chỉnh theo viewport.** Chi tiết truyện thu Mục lục về một cột ở `≤ 1160px` và thu bố cục chính về một cột ở `≤ 980px`. Dịch tạm trên Web xếp dọc ở `≤ 860px`. Các ngưỡng này thuộc từng màn hình. [Chi tiết truyện](../src/features/library/styles/story-detail.css) · [Dịch tạm](../src/features/names-convert/styles/temporary-translation.css)

Hệ quả cho thiết kế: giao diện App phải trông cân đối ở cả `390px` lẫn `711–899px`. Thanh dưới năm cột chỉ còn hai nút từng trông thô ở `711px` và là lý do gom về một thanh (`b6dcd554`).

### 2.2 Cách thao tác

| Việc cần hỗ trợ | Giao diện Web | Giao diện App |
|---|---|---|
| Mở công cụ đọc | Nút trên thanh, hover sát mép hoặc phím tắt. | Chạm vùng trống để gọi thanh. Trong Convert/AI, chạm từ dành cho tra và sửa Name. |
| Dùng bàn phím | `←/→` chuyển chương, `[` hoặc `T` mở Mục lục, `]` hoặc `A` mở AI, `L` Nghe, `S` Hiển thị, `N` Name, `1/2/3` đổi chế độ đọc, `F` ẩn/hiện thanh, `?` trợ giúp. | Giữ các nút có tên rõ và dùng được bằng bàn phím. Khi bàn phím ảo mở, người dùng phải thấy ô đang nhập và tới được thao tác tiếp theo. |
| Quay lại | `Esc` được xử lý trong bảng hoặc qua back stack. Phím tắt Reader nhường cho ô nhập, bộ gõ và lớp phủ chặn. | Luôn có đường đóng nhìn thấy trên bảng. APK còn hỗ trợ Back hệ thống. Khi bàn phím đã đóng, một lần Back đóng một lớp đang chặn. |
| Xem hai việc cùng lúc | Đặt nguồn cạnh kết quả khi hữu ích và có đủ chỗ. Nếu vẫn chọn Web ở cửa sổ hẹp, Dịch tạm xếp hai phần theo chiều dọc. | Dùng tab để dành chỗ cho phần đang thao tác, hoặc mở bảng để chỉnh nhanh trong khi đọc. Cửa sổ PC hẹp dùng các mẫu này khi chọn bề mặt App. |

`Ctrl+Shift+D` là thao tác gửi nội dung từ STV17 sang Dịch tạm. Các phím tắt Reader nằm trong [useReaderHotkeys](../src/features/reader/hooks/useReaderHotkeys.ts). [Thứ tự xử lý Back](../src/core/back-stack.ts)

---

## 3. Quy chuẩn theo từng lớp giao diện

### 3.1 Cỡ chữ và kích thước điều khiển

- **Web.** `:root` giữ `15px` để `rem` và `@container` ổn định. Token bề mặt: chữ giao diện `13.5px`, điều khiển `13px`, tiêu đề thẻ `15px`, tiêu đề mục `16.5px`, tiêu đề trang `22px`. Điều khiển thường cao `34px`, loại nhỏ `30px`, nút chính và dòng Mục lục `38px`. Các cỡ này bù cho chiều cao chữ thường lớn của Be Vietnam Pro và Lora. [Token kích thước](../src/shared/styles/tokens.css)
- **App.** Chữ thường `15px`, tiêu đề thẻ `18px`, tiêu đề trang `25px`. Điều khiển thường cao `44px`, loại nhỏ `40px`, loại lớn `48px`, dòng Mục lục `50px`. Ô nhập ưu tiên chữ dễ đọc và cần kiểm khi bàn phím thật mở.
- **Ngoại lệ có chủ đích trong Reader.**
  - Thanh đọc một hàng trên App: nút biểu tượng `40×40px`, nén còn `38×38px` ở `≤ 360px`; nút AI dạng viên tối thiểu `56px` (`52px` ở `≤ 360px`). Ở `≤ 480px`, tên chương ẩn khi thanh chứa đủ nút. [CSS Reader](../src/shared/styles/surface-reader.css)
  - Cụm nút nổi cạnh phải (Web và App): AI `62×40px`, Nghe tròn `52×52px`, Hiển thị tròn `48×48px`; độ mờ `0.5` khi nghỉ, `0.96` khi hover, focus hoặc đang nghe.
- **Không viết cứng** chiều cao hay cỡ chữ lên selector dùng chung; đi qua `--ctrl-h*` và `--fs-*`. Cỡ chữ nội dung truyện luôn theo lựa chọn riêng của người đọc.

### 3.2 Khung vỏ và điều hướng quay lại

- **Web.** Rail dọc rộng `204px`, thu gọn còn `64px`. Thanh đọc dùng đường quay lại của trình duyệt. `Esc` đi qua lớp phủ đang hoạt động; nếu focus còn trong ô nhập, bộ xử lý cấp trang chỉ xét lớp có ưu tiên cao hơn `CHROME`. [Back stack](../src/core/back-stack.ts)
- **App.** Thanh điều hướng đáy phục vụ Tủ sách, Dịch tạm và Cài đặt; ẩn ở Reader, Chi tiết truyện và khi bàn phím mở. Back xử lý ưu tiên cao trước (`MODAL 40`, `WORD_POPUP 30`, `PANEL 20`, `SETTINGS_SUBPAGE 15`, `SELECTION 10`, `CHROME 5`). Trong cùng mức, lớp đăng ký sau được xét trước.

### 3.3 Tủ sách, Phòng tối và Chi tiết truyện

- **Truyện vừa đọc.** Tối đa bốn truyện. Khi vùng chứa `≥ 48rem`, kệ ghim bên trái (`minmax(16.5rem, 18.25rem)`). Dưới ngưỡng đó, kệ mặc định thu gọn ở đầu trang để còn thấy kệ chính. Ngưỡng theo vùng chứa áp dụng cho cả hai bề mặt. [Danh sách truyện vừa đọc](../src/features/library/services/recent-reads.ts) · [Bố cục kệ](../src/features/library/styles/library.css)
- **Web.** Chi tiết truyện có hai cột ở khung rộng (`minmax(300px, 336px) 1fr`). Cột trái giữ thông tin, nút đọc và công cụ. Cột phải là Mục lục. Menu `⋯` mở popover rộng `min(256px, 100vw - 32px)` cạnh nút.
- **App.** Chi tiết truyện xếp một cột. Cụm Đọc tiếp và Đọc từ đầu dính đáy và ẩn khi bàn phím mở. Menu `⋯` mở bảng ở đáy.
- **Vùng chứa hẹp (`≤ 619px`, cả App lẫn Web chia đôi).** Lưới dùng bìa đứng: 2 cột dưới `460px`, 3 cột từ `460–619px`.

### 3.4 Reader

- **Một thanh đọc chính.** Web dùng thanh `44px`, App dùng thanh `52px`. Không thêm thanh thứ hai. Cả hai bề mặt cho đặt thanh Ở trên hoặc Ở dưới (`webBarPosition`).
- **Nổi cạnh phải** (`webQuickToolsPosition = 'right'`) chuyển AI, Nghe và Hiển thị sang cụm bên phải; nút Dừng xuất hiện khi đang nghe. Khi cụm rút gọn, kiểm đường gọi lại bằng chạm hoặc chuột. [Thanh App](../src/features/reader/components/ReaderAppChrome.tsx) · [Thanh Web](../src/features/reader/components/ReaderWebChrome.tsx)
- **Cây Reader ổn định.** Giữ một cây `.reader-layout > .reader-canvas` xuyên suốt lúc đổi bề mặt, dời thanh hoặc ẩn/hiện điều khiển. Kiểm đoạn đang đọc với cả TXT và EPUB. [ReaderLayout](../src/features/reader/components/ReaderLayout.tsx#L100-L119)
- **Chạm và cuộn trên App.** Chạm vùng trống bật/tắt thanh; chạm nút, từ Convert, đoạn đang chọn hoặc cuộn giữ đúng thao tác đó. Gắn `data-ptr-block` cho vùng tương tác dễ kích hoạt kéo làm mới. Với EPUB, kiểm trong khung nội dung của chương. [Xử lý chạm](../src/features/reader/components/Reader.tsx)
- **Mở công cụ.**
  - **Web.** Rê chuột vào vùng cách mép đặt thanh `≤ 52px` để gọi thanh đọc. Với tùy chọn Nổi cạnh phải, vùng gọi cụm công cụ cách mép phải `≤ 110px` và mép dưới `≤ 280px`. Khi đổi cách ẩn/hiện, kiểm người dùng chọn Web trên màn cảm ứng vẫn gọi được công cụ khi thanh đã ẩn. Mục lục và dock công cụ ghim được, đổi bề rộng `280–720px`. Dock bên phải có Dịch AI, Nghe, Hiển thị, Name và Hướng dẫn. Tra từ mở popup tại từ đã chọn. [Thanh Web](../src/features/reader/components/ReaderWebChrome.tsx)
  - **App.** Công cụ và chỉnh từ mở bảng ở đáy. Hiển thị và Nghe sách giữ phần nội dung phía sau nhìn thấy được. Đóng bảng Nghe khi audio còn chạy sẽ hiện trình phát thu gọn. Trình phát dời lên khi thanh đọc đặt ở dưới và đang hiện.

Readest cũng đặt thanh công cụ đọc như một lớp phủ trên nội dung. Có thể tham khảo cách đặt thanh khi cần giữ đoạn đọc đứng yên trong lúc gọi công cụ. [Mã thanh đọc Readest](https://github.com/readest/readest/blob/main/apps/readest-app/src/app/reader/components/HeaderBar.tsx)

### 3.5 Màn hình tác vụ kép

- **Dịch tạm.** Web dùng `minmax(340px, 40fr) minmax(0, 60fr)` ở `> 860px`, rồi xếp phần nhập trên phần kết quả khi hẹp hơn. App dùng hai tab **Nguồn & Name** và **Đọc kết quả**. [Bố cục Dịch tạm](../src/features/names-convert/styles/temporary-translation.css)
- **Cài đặt.** Web dùng danh mục bên trái. App chọn một mục để mở trang con, rồi quay lại danh sách. [SettingsNav](../src/features/settings/components/SettingsNav.tsx)

---

<a id="chon-mau"></a>

## 4. Bảng chọn mẫu theo việc người dùng cần làm

| Việc cần làm | Mẫu đang dùng ở Thư Phòng | Dấu hiệu thiết kế đạt |
|---|---|---|
| Sửa thông tin hoặc xóa một truyện | Web mở menu `⋯` cạnh thẻ. App mở bảng ở đáy. Dùng lại [BookActions](../src/features/library/components/BookActions.tsx). | Menu có tên truyện. Đóng menu quay về nút đã mở nếu nút còn tồn tại. Xóa đi qua luồng xác nhận hiện có. |
| Chỉnh cỡ chữ hoặc giọng đọc và theo dõi kết quả | Web mở công cụ bên phải. App dùng bảng không phủ mờ cho Hiển thị và Nghe sách. [Công cụ Reader](../src/features/reader/components/ReaderAppChrome.tsx) | Đổi cỡ chữ thấy ngay đoạn đang đọc. Đóng bảng nghe vẫn tiếp tục phát. Khi bàn phím mở hoặc chữ lớn, vẫn tới được điều khiển cuối. |
| Tìm chương hoặc sửa Name | Web có bảng Mục lục và công cụ Name. App mở bảng Mục lục (`85dvh`) hoặc danh sách Name (`92dvh`); chạm một từ mở bảng chỉnh từ tại chỗ. [Bảng thích ứng](../src/shared/surface/AdaptivePanel.tsx) · [Tra và sửa từ](../src/features/reader/components/WordPopup.tsx) | Có thể tìm, cuộn và chọn mục cuối. Hủy chỉnh Name quay lại đoạn đang đọc; chọn chương mới đưa đến đúng chương. |
| Nhập nguồn rồi đọc kết quả dịch | Dịch tạm trên Web dùng hai cột khi đủ rộng. App dùng hai tab Nguồn & Name và Đọc kết quả. [Dịch tạm](../src/features/names-convert/components/TemporaryTranslation.tsx) | Đổi tab rồi quay lại vẫn thấy bản nháp và kết quả. Khi dán nguồn dài, nút dịch còn tiếp cận được. |
| Đi vào một nhóm cài đặt | Web dùng danh mục bên trái, nội dung bên phải. App đi từ danh sách vào trang con. [Điều hướng Cài đặt](../src/features/settings/components/SettingsNav.tsx) | Quay lại một lần trở về đúng danh sách. Giá trị vừa chọn hiển thị đúng khi mở lại. |
| Theo dõi dịch, nghe hoặc tải trước khi đang đọc | Dùng trạng thái sẵn có trong công cụ Reader. Với tác vụ chạy nền, APK dùng cơ chế Android; Web/PWA xét quyền thông báo và trạng thái tab. [Xử lý tác vụ nền](../src/core/background-work.ts) | Đoạn đang đọc vẫn nhìn rõ. Người dùng phân biệt được đang chạy, đang chờ và đã dừng; nút Dừng còn dùng được khi tác vụ hỗ trợ hủy. |
| Xác nhận thao tác chặn luồng | Dùng [Modal hiện có](../src/shared/components/common.tsx) cho bước xác nhận bắt buộc. Xác định bảng có chặn tương tác nền trước khi đặt `aria-modal`. | Khi modal mở, Tab và Shift+Tab ở trong hộp; đóng trả focus về nút mở hoặc vị trí hợp lý nếu mục vừa bị xóa. Với bảng chỉnh trực tiếp, vẫn thao tác được phần nền đã thiết kế cho việc xem thử. |

`AdaptivePanel` chuyển focus khi mở và trả focus về phần tử ban đầu nếu còn trong trang. Với bảng chặn tương tác nền, thử Tab và Shift+Tab ở hai đầu thứ tự focus để kiểm focus có ở lại trong bảng. Với bảng chỉnh trực tiếp, thử thêm việc chuyển focus về nội dung bên dưới. [Mã AdaptivePanel](../src/shared/surface/AdaptivePanel.tsx) · [Mẫu hộp thoại của W3C](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)

---

<a id="doc-yeu-cau"></a>

## 5. Đọc yêu cầu chỉnh giao diện

Người dùng thường gửi yêu cầu qua ảnh hoặc chú thích trên phần tử, kèm một câu ngắn. Bảng dưới rút từ các lượt trong tháng 11/2026.

| Câu người dùng viết | Hiểu thành | Không làm |
|---|---|---|
| "không cần thiết" | Gỡ đúng phần tử được chỉ và CSS chết của nó (`3c34e2a0`, `0d885d27`). | Dời phần tử sang menu khác, thêm đường thay thế, sửa test không liên quan. |
| "tù quá", "rối", "đặt hết vào 1 thanh" | Xác định chỗ gây vướng từ ảnh và thao tác đang làm. Khi người dùng yêu cầu một thanh, gom các điều khiển vào thanh sẵn có (`b6dcd554`). | Thêm hàng, thêm thanh, hay đổi tính năng của từng nút. |
| "có cài đặt để … nằm ở dưới / bên phải" | Thêm tùy chọn và giữ mặc định cũ. Kiểm cả vị trí mặc định và vị trí vừa thêm (`5a6dc4a7`). | Đổi luôn mặc định cho mọi người. |
| "chói", "khó nhìn" | Chỉnh token màu cho cả ba theme và giá trị người dùng đã lưu (`dffe254c`). | Chỉ đổi một theme hoặc chỉ màu mặc định. |
| "undo lại" | Hoàn tác phần vượt yêu cầu, giữ đúng phần đã được đồng ý. | Hoàn tác cả thay đổi người dùng đã chấp nhận. |

Nếu chú thích chỉ vào một phần tử nhưng câu chữ áp dụng được cho nhiều nơi, sửa phần tử đó trước và nêu các chỗ tương tự trong phần trả lời để người dùng chọn.

---

## 6. Hành vi và dữ liệu cần bảo toàn

- **Thư viện.** Giữ quan hệ Tác giả (Album) → Series (Album con) → Truyện → Chương. Mục vừa đọc thuộc đúng không gian Thư phòng hoặc Phòng tối. Khi xóa, đợi cloud xác nhận trước khi dọn bản trên máy. [Bản đồ thao tác thư viện](LIBRARY-ACTION-REUSE.md)
- **Reader.** Giữ ba chế độ Gốc, Convert, Dịch AI, thao tác tra/sửa Name, vị trí đọc và trạng thái nghe. Thông tin chờ/chạy/lỗi có nhãn đọc được kể cả khi khó phân biệt màu. [Đặc tả Reader](UI-REDESIGN-SPEC.md) · [Luồng sửa Name](../e2e/reader-word-popup.spec.ts)
- **Mốc hồi quy.** E2E kiểm màu AI sẵn sàng `#166534`, đang tải/chờ `#92400e`, popup từ Web rộng `256px`, và nền EPUB tối `#161b19`. Bài kiểm tên truyện dài đo ở `320`, `390`, `522` và `1280px`. Khi chỉnh đúng component đó, xem cả điều kiện của ca kiểm và hành vi cần giữ. [Trạng thái AI](../e2e/ai-prewarm-recovery.spec.ts) · [Popup từ](../e2e/reader-word-popup.spec.ts) · [Nền EPUB](../e2e/epub.spec.ts) · [Tiêu đề thẻ](../e2e/shelf-title-readability.spec.ts)

---

<a id="kiem-giao-dien"></a>

## 7. Checklist 12 điểm và tình huống kiểm chứng

Chọn các mục liên quan đến phần vừa sửa. Với thay đổi chỉ ở tài liệu, kiểm nội dung, liên kết và phạm vi diff theo [AGENTS.md](../../AGENTS.md).

1. **Mặt trang.** Chạy một tác vụ nền rồi tiếp tục đọc. Tiến trình thường ngày giữ gọn trong công cụ đã có.
2. **Thanh đọc.** Thử vị trí Trên, Dưới và Nổi cạnh phải nếu thay đổi liên quan. Mỗi lần chỉ có một thanh đọc chính.
3. **Bảng nhanh.** Ở cỡ chữ thông thường, thao tác chính hiện ngay. Khi tăng cỡ chữ, mở mục nâng cao hoặc bật bàn phím, vẫn tới được mục cuối và nút đóng bằng một vùng cuộn.
4. **Nút và nhãn.** Mỗi nút mới phục vụ một thao tác cần thiết. Nút biểu tượng có tên truy cập; lỗi chỉ rõ việc người dùng có thể làm.
5. **Mật độ.** Dùng token của bề mặt cho nút, tiêu đề và ô nhập. Cỡ chữ nội dung truyện theo lựa chọn riêng của người đọc.
6. **Bàn phím.** Thử Tab, Shift+Tab, kích hoạt và đóng. Kiểm focus nhìn thấy, đúng thứ tự, trở về đúng chỗ; thử gõ tiếng Việt trong ô nhập có phím tắt Reader.
7. **Chạm và cuộn.** Chạm một từ, chọn văn bản và cuộn qua đoạn dài. Lệnh tra/sửa Name và cuộn hoạt động độc lập với thao tác gọi thanh.
8. **Lớp phủ.** Mở bảng, rồi mở hộp con. Khi bàn phím đã đóng, thử Back trên APK và Esc trên Web. Chỉ lớp trên cùng đóng. Thử riêng khi bàn phím đang mở để quan sát hệ điều hành xử lý phím Back thế nào và focus còn ở đâu.
9. **Vị trí đọc.** Ở cùng một chương, đổi bề mặt hoặc dời thanh đọc. Đối chiếu đoạn đang đọc và vị trí cuộn, kể cả EPUB. [Cây Reader ổn định](../src/features/reader/components/ReaderLayout.tsx)
10. **Thư viện.** Với tên dài và Album lồng nhau, chuyển Lưới, Danh sách và Thu gọn. Bố cục vẫn phân biệt được, chọn đúng truyện, trang vừa bề ngang.
11. **Màu và chuyển động.** Với phần đổi màu, kiểm Trắng/Giấy/Tối và các trạng thái chọn, focus, disabled liên quan. Nếu sửa nền đọc, kiểm thêm preset Reader bị ảnh hưởng. Với hiệu ứng mới, thử chế độ giảm chuyển động.
12. **Phát hành.** Xác định nơi chứa phần thay đổi. Web/PWA nhận bản Pages; phần web đóng trong APK theo luồng OTA; thay đổi native theo luồng APK. Ghi rõ bề mặt, nền tảng và phần đã xác minh. [Phát hành Android](ANDROID-APK.md)

### Ma trận theo tình huống

Các hàng dùng **Tự động** trừ khi ghi rõ lựa chọn thủ công. Kích thước là viewport theo CSS pixel; số cột Tủ sách còn phụ thuộc chiều rộng vùng chứa.

| Tình huống | Bề mặt dự kiến | Thao tác và kết quả cần quan sát |
|---|---|---|
| Windows, chuột chính xác, `1280×800` | Web | Mở công cụ bằng bàn phím, ghim dock, thu/mở rail. Phần chữ và thẻ sách dùng phần ngang còn lại. |
| Trình duyệt `920×740`, đổi thiết bị đầu vào chính | Chuột chính xác → Web; `pointer: coarse` → App | Kiểm cùng một màn hình với hai kiểu con trỏ. Công cụ mở đúng mẫu và vẫn đóng được. |
| Windows chia đôi, `711×740` | App | Dùng chuột bấm thanh đọc. Kéo cửa sổ qua `899 → 900px` với chuột chính xác. Giữ đoạn đang đọc khi thanh đổi kiểu. |
| Windows chọn **Web**, thu Dịch tạm qua `861 → 860px` | Web | Nguồn và kết quả chuyển từ hai cột sang xếp dọc. Giữ bản nháp, kết quả và đường tới nút Dịch. |
| Chrome Android/PWA, `390×844` | App | Chạm Hiển thị rồi chỉnh chữ. Mở bảng có ô nhập và bàn phím. Người dùng thấy trường đang sửa, có thể lưu hoặc đóng. |
| Màn hẹp, `320×568` | App | Thử tên truyện dài và chữ lớn. Lưới còn phân biệt được với Danh sách; tiếp cận được thao tác cuối, trang không tràn ngang. |
| APK rộng chọn **Web** rồi về **Tự động** | Web khi chọn tay, App khi về Tự động | Mở công cụ bằng chạm, thử Back và tải lại. Đối chiếu bề mặt đã chọn và hành vi native liên quan. |

Lượt v2.3 đã đối chiếu mã nguồn, ca kiểm hiện có, nhật ký và liên kết. Các hàng trong bảng là tình huống nghiệm thu cho lượt sửa giao diện sau. Khi báo kết quả, ghi thiết bị hoặc trình duyệt mô phỏng đã dùng, nhất là với bàn phím, Back, safe-area và OTA.
