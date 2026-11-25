# Nguồn skill tham khảo cho DOCTAILIEU

Ngày: 22/11/2026. Phạm vi: danh mục nguồn skill tham khảo phục vụ phát triển và cải thiện thiết kế web Thư phòng; chỉ tài liệu, không thay đổi code ứng dụng, không thêm dependency/provider/hạ tầng.

| Nguồn | Dùng cho việc gì trong DOCTAILIEU |
|---|---|
| [Matt Pocock Skills](https://github.com/mattpocock/skills) | Làm rõ yêu cầu, lập kế hoạch, chẩn đoán lỗi khó, thiết kế module, TDD và rà soát mã theo yêu cầu. |
| [Impeccable](https://github.com/pbakaus/impeccable) | Rà soát và tinh chỉnh UI/UX hiện có của Thư phòng, như bố cục, độ dễ đọc, vùng bấm, trạng thái điều khiển và giao diện mobile. |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill) | Tham khảo hướng thiết kế khi làm màn hình mới hoặc muốn thay đổi phong cách trực quan rõ rệt. |
| [Vercel Agent Skills](https://github.com/vercel-labs/agent-skills) | Rà soát mã React, hiệu năng render và các quy tắc giao diện web. |
| [Cloudflare Skills](https://github.com/cloudflare/skills) | Làm việc với Workers, Wrangler và Durable Objects khi nhiệm vụ liên quan đến backend hoặc triển khai. |
| [Anthropic Skills](https://github.com/anthropics/skills) | Tạo, chỉnh sửa và kiểm tra tài liệu Word, PDF, Excel và PowerPoint. |

## Thứ tự ưu tiên cho Thiết kế và tinh chỉnh Thư phòng

Luồng ưu tiên: **Matt Pocock → Impeccable → Vercel**.

- **Matt Pocock**: đọc luồng hiện tại và chốt phạm vi.
- **Impeccable**: quyết định cách sửa giao diện (bố cục, độ dễ đọc, vùng bấm, trạng thái điều khiển, giao diện mobile).
- **Vercel**: rà soát phần React đã sửa (hiệu năng render, quy tắc giao diện web).
- **Taste Skill**: bổ sung khi cần khám phá một hướng thiết kế mới hoặc thay đổi phong cách trực quan rõ rệt.

## Ràng buộc áp dụng và giới hạn

- Chỉ áp dụng phần tương thích với kiến trúc hiện có của `private-novel/`, phạm vi đã duyệt và các ràng buộc bảo toàn trong [AGENTS.md](../../AGENTS.md).
- Nguồn skill chỉ mang tính tham khảo định hướng, không phải bằng chứng nghiệm thu và không tự cấp phép thêm dependency, provider hay hạ tầng.
- Tài liệu ghi nhận danh mục tham khảo cho tương lai; chưa tự cài hoặc chuyển các skill còn thiếu vào Antigravity trong lượt này.
