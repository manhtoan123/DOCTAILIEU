# Kho prompt gọn hơn — 16/10/2026

## Bố cục cài đặt 18/11/2026

`AiSettingsWorkspace` gom trang thành Prompt Dịch, Convert & Name và Model & API keys. Các khối vẫn được mount khi đổi tab để giữ state, bản nháp và subscription. Desktop dùng danh sách 32% và trình sửa 68%. Mobile chọn prompt để mở vùng soạn có nút quay lại. Phần model trong trình sửa nằm trong details mở rộng, các biến tiếp tục dùng cơ chế chèn tại con trỏ của AiPromptEditor.

Xung đột có một banner đếm và Modal dùng chung của ứng dụng. Nội dung so sánh cùng hai callback resolvePromptConflict được chuyển nguyên vào Modal. Các hàm savePromptProfile, copyPromptProfile, saveCustomAiDraft, syncPromptStock, queueAiSettings, lưu Convert/Name và lưu API keys giữ cơ chế hiện có. AiKeySettings chuyển xuống dưới AiFallbackOrderSettings. Mỗi hàng model giữ xử lý pointer/mũi tên/switch và dữ liệu ai-fallback-settings.

Tham khảo [W3C Disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/) cho phần mở rộng cấu hình model. Dùng details HTML và token theme hiện có. Kiểm tra và bản phát hành xem nhật ký HANDOFF-LOG.

Build trước/sau đạt. Baseline 4/4, preview 4/4 và production 4/4 qua `npm.cmd run test:e2e -- --config=.dsh-tmp/ai-layout-smoke.config.ts --workers=1 --reporter=line`. Kiểm nhân bản/lưu prompt, hai phiên xung đột, giữ bản nháp, lưu Convert/Name, bật/tắt, mũi tên và kéo model, chèn biến, reload. Ảnh ba theme ở 1280×800 và 360×800 trong `.dsh-tmp/ai-layout-*.png`. Dữ liệu tổng hợp và API đồng bộ giả lập, Android mô phỏng.

Unit bổ sung 69/73. Ba ca prompt-stock kỳ vọng cấu trúc settings cũ thiếu trường, một ca prompt-sync-runtime lỗi workerd/D1 internal error. Chạy lại riêng hai file cho cùng bốn lỗi. Các service và test này giữ nội dung trước refactor. Log `.dsh-tmp/ai-layout-unit.log`, `.dsh-tmp/ai-layout-existing-failures.log`. Dự án chưa có script lint. Chưa thử API keys thật hoặc Android thật.

Pages `c1bcade5`, canonical `index-BvKUr9ne.js`, rollback `af8b5e7b`.

Gom tên trùng trong cùng phạm vi thành một thẻ, mở bản có updatedAt mới nhất. Theo yêu cầu16/10, bỏ ô chọn “Phiên bản” và số phiên bản trên thẻ; mẫu mặc định vẫn ẩn. Không xóa bản cũ, không đổi ID/stock/lựa chọn Reader hoặc logic lưu/đồng bộ. Reader vẫn giữ cấu hình đang dùng theo ID, không bị ép sang prompt khác.

Phạm vi UI: src/ui/PromptStockPanel.tsx; cập nhật e2e/prompt-list.spec.ts và scripts/smoke-prompt-list-production.mjs. Build một lần PASS; E2E2/2 Chrome+Android-layout PASS: không có versioncontrol/badge, mở bản mới, reload đúng, stock và lựa chọn cũ vẫn giữ. Không chạy full suite/reviewer vì không đổi logic dữ liệu.

Pages79640803/master, bundle index-CjD4xI-W.js; Worker777fc28f-990c-45cf-b871-bdcdb49ca1ad không đổi. Production smoke PASS:5profile→3thẻ,2nhóm trùng tên mở bản mới nhất, không versioncontrol/badge, cloudwrites0, canonicalHTML khớpdist. Không reload usertab hoặc sửa prompt thật. Logs .dsh-tmp/prompt-simple/; ảnh/report .dsh-tmp/prompt-list/production.png và production.json.
