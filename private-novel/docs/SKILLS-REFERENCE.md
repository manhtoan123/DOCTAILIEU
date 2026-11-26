# Nguồn skill tham khảo cho DOCTAILIEU

Ngày: 26/11/2026. Phạm vi: danh mục nguồn skill tham khảo phục vụ phát triển và thiết kế lại giao diện app **Thư Phòng** (Web + Android APK). Các skill cốt lõi đã được cài trực tiếp vào [`.agents/skills/`](../../.agents/skills/) để Antigravity tự động phát hiện theo từng tác vụ.

| Skill / Nguồn | Trạng thái trong `.agents/skills/` | Dùng cho việc gì trong DOCTAILIEU |
|---|---|---|
| [reading-app-ui](../../.agents/skills/reading-app-ui/SKILL.md) *(nội bộ dự án)* | **Đã cài** | Quy chuẩn UI app đọc truyện (MTC 1.3.2, Readest, Book's Story, Anx Reader, LNReader, QuickNovel) và ràng buộc Album / 3 theme / tính năng cốt lõi của Thư Phòng. |
| [Matt Pocock Skills](https://github.com/mattpocock/skills) | **Đã cài** (`codebase-design`, `to-spec`, `diagnosing-bugs`, `grill-with-docs`) | Làm rõ yêu cầu, lập đặc tả thiết kế, chẩn đoán lỗi khó và thiết kế module gọn. |
| [Impeccable](https://github.com/pbakaus/impeccable) | **Đã cài** (`impeccable`) | Rà soát và tinh chỉnh UI/UX của Thư Phòng: phân cấp thị giác, độ dễ đọc, vùng chạm `>=48px`, trạng thái điều khiển và bố cục mobile/Android (`reference/android.md`). |
| [Capgo Capacitor Skills](https://github.com/Cap-go/capgo-skills) | **Đã cài** (`capacitor-best-practices`, `capacitor-performance`, `capacitor-offline-first`, `capacitor-accessibility`, `capacitor-keyboard`) | Chuẩn hóa trải nghiệm Android WebView / APK: safe-area, bàn phím, khả năng truy cập, offline-first và hiệu năng native bridge. |
| [Vercel Agent Skills](https://github.com/vercel-labs/agent-skills) | **Đã cài** (`react-best-practices`, `web-design-guidelines`, `composition-patterns`, `react-view-transitions`) | Rà soát mã React, tối ưu render danh sách/Reader, giảm re-render và hiệu ứng chuyển cảnh mượt. |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill) | **Đã cài** (`design-taste-frontend` — bản `SKILL.md` + `references/`, lược `assets/` landing-page nặng) | Tham khảo hướng thẩm mỹ mới khi tạo màn hình mới hoặc đổi phong cách trực quan rõ rệt. |
| [Cloudflare Skills](https://github.com/cloudflare/skills) | Có sẵn ở global (`~/.agents/skills/`) | Làm việc với Workers, Wrangler, D1 và R2 khi tác vụ liên quan backend hoặc triển khai. |
| [Anthropic Skills](https://github.com/anthropics/skills) | Tham khảo ngoài khi cần | Tạo, chỉnh sửa và kiểm tra tài liệu Word, PDF, Excel, PowerPoint. |

## Thứ tự ưu tiên cho Thiết kế lại giao diện App Thư Phòng

Luồng ưu tiên: **Matt Pocock → Impeccable + reading-app-ui → Capacitor → Vercel (+ Taste Skill)**.

- **Matt Pocock (`to-spec` / `codebase-design`)**: đọc luồng hiện tại và chốt phạm vi trước khi sửa.
- **Impeccable + `reading-app-ui`**: quyết định bố cục chuẩn app đọc truyện (Bottom Nav, Bottom Sheet, Top/Bottom Reader bar, nút 48px, safe-area) mà vẫn bảo toàn 3 theme Trắng/Giấy/Tối và cây Album.
- **Capacitor**: kiểm tra tương thích Android APK (`safe-area`, cuộn, bàn phím, gesture kéo tải lại).
- **Vercel (`react-best-practices`)**: rà soát hiệu năng render React sau khi sửa.
- **Taste Skill (`design-taste-frontend`)**: tham khảo bổ sung khi cần nâng tầm thẩm mỹ tổng thể.

## Ràng buộc áp dụng và giới hạn

- Chỉ áp dụng phần tương thích với kiến trúc hiện có của `private-novel/`, phạm vi đã duyệt và các ràng buộc bảo toàn trong [AGENTS.md](../../AGENTS.md) (giữ phân cấp Album → Series → Truyện → Chương, không thêm quảng cáo/paywall/dependency ngoài).
- Nguồn skill và các app tham khảo chỉ mang tính định hướng thiết kế, không thay thế kiểm tra Build / E2E / Android thực tế ([chi tiết nghiên cứu app đọc truyện](APP-UI-REDESIGN-RESEARCH.md)).
