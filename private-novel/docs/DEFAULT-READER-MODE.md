# Cấu hình Mặc định Mở chương (Bản gốc / Bản Convert)

Cập nhật: 17/11/2026. Trạng thái: Đã triển khai và phát hành production (`7a0a871a` trên branch `master`).

## 1. Bối cảnh & Yêu cầu
- Trước đây, ứng dụng luôn mở chương ở chế độ Bản gốc (`'raw'`) khi người đọc mở truyện hoặc vào một chương mới (`useState<'raw'|'convert'|'ai'>('raw')`), trừ khi đang nghe dở TTS hoặc khôi phục phiên đọc AI.
- Người dùng mong muốn có tùy chọn cấu hình trong mục Cài đặt để có thể linh hoạt chuyển chế độ mặc định khi mở chương giữa **Bản gốc** và **Bản Convert**.

## 2. Tham khảo mã mở & Thực tiễn GitHub
- **Foliate** ([johnfactotum/foliate](https://github.com/johnfactotum/foliate)): Quản lý `reading-preferences` đồng bộ cùng theme/font trong persistent store; áp dụng ngay khi mount chapter viewer mà không ghi đè tiến trình đọc.
- **Readium Web** ([readium/readium-css](https://github.com/readium/readium-css)): Phân tách rõ ràng giữa *cấu hình hiển thị* (appearance/reader settings) và *trạng thái phiên đọc tức thời* (touched session mode).
- **Áp dụng vào Private Novel Reader**:
  - Mở rộng schema `ReaderSettings` với thuộc tính `defaultMode?: 'raw' | 'convert'`.
  - Giá trị mặc định hệ thống: `'raw'` (bảo toàn tương thích ngược 100% với toàn bộ test suite và hành vi hiện hữu).
  - Người dùng có thể tùy biến sang `'convert'` hoặc `'raw'` tại 2 vị trí tiện lợi:
    1. Trang Cài đặt chính: **Cài đặt → Giao diện** (`/settings/appearance` trong `App.tsx`).
    2. Menu điều khiển nhanh trong Reader: **Cài đặt hiển thị (bánh răng ⚙)** (`DisplaySettings` trong `ReaderTools.tsx`).

## 3. Kiến trúc & Các tệp đã chỉnh sửa
- [domain.ts](file:///C:/Users/toann/OneDrive/Documents/ChatGPT/DOCTAILIEU/private-novel/src/core/domain.ts#L21): Bổ sung `defaultMode?: 'raw'|'convert'` vào interface `ReaderSettings` và `defaultMode: 'raw'` vào `defaults`.
- [shared-state-schema.ts](file:///C:/Users/toann/OneDrive/Documents/ChatGPT/DOCTAILIEU/private-novel/src/features/sync-cloud/services/shared-state-schema.ts#L49): Thêm validate `defaultMode: enumValue(v.defaultMode, ['raw', 'convert'])` cho kind `'reader'`, đảm bảo sync cloud an toàn và không gây conflict schema.
- [reader-theme.ts](file:///C:/Users/toann/OneDrive/Documents/ChatGPT/DOCTAILIEU/private-novel/src/features/reader/services/reader-theme.ts#L14): Thêm hàm `setDefaultReaderMode(mode: 'raw' | 'convert')` thao tác nguyên tử dưới queue lock `'reader'`.
- [ReaderTools.tsx](file:///C:/Users/toann/OneDrive/Documents/ChatGPT/DOCTAILIEU/private-novel/src/features/reader/components/ReaderTools.tsx#L40): Bổ sung combobox chọn "Mặc định mở chương" và reset về mặc định trong nút "Mặc định hiển thị".
- [App.tsx](file:///C:/Users/toann/OneDrive/Documents/ChatGPT/DOCTAILIEU/private-novel/src/App.tsx#L521): Thêm panel "Chế độ đọc sách" trong tab Giao diện.
- [Reader.tsx](file:///C:/Users/toann/OneDrive/Documents/ChatGPT/DOCTAILIEU/private-novel/src/features/reader/components/Reader.tsx#L84): Khởi tạo và đồng bộ `mode` ban đầu theo `defaultMode` khi người đọc chưa chạm đổi chế độ thủ công (`!modeTouched.current`).

## 4. Bằng chứng kiểm thử & Triển khai
- **Unit test**:
  - [ui-theme-independent-review.test.ts](file:///C:/Users/toann/OneDrive/Documents/ChatGPT/DOCTAILIEU/private-novel/tests/ui-theme-independent-review.test.ts): 9/9 pass (bao gồm 2 test regressions mới kiểm tra `setDefaultReaderMode` lưu IndexedDB và validation schema sync cloud).
- **E2E Preview (Playwright)**:
  - `playwright.epub-preview.config.ts`: 5/5 pass (2 skipped).
- **Biên dịch (Build)**:
  - `npm.cmd run build`: Mã thoát 0, hoàn tất sạch trong 9.97s, bundle chính `index-u9nETl4L.js`.
- **Triển khai (Cloudflare Pages)**:
  - Deployment ID: `d0245b15`.
  - Preview URL: `https://d0245b15.thu-phong-private.pages.dev`.
  - Canonical/Production URL: `https://thu-phong-private.pages.dev/` xác nhận HTTP 200 OK.

## 5. Giới hạn còn lại
- Chế độ mở chương mặc định chỉ áp dụng khi mở chương mới hoặc lần đầu vào truyện; trong một phiên đọc đang diễn ra, nếu người dùng đã chủ động bấm nút chuyển chế độ (Convert / Bản gốc / AI), chế độ đang đọc sẽ được duy trì khi chuyển chương tiếp theo theo đúng trải nghiệm đọc sách liên tục.
