# Thứ tự model dự phòng

## Hành vi

- Danh sách nằm trong Cài đặt → Dịch AI và áp dụng chung cho Reader trên thiết bị. Công tắc từng hàng bật hoặc tắt model cho chế độ **Tự động hạ model**. Danh sách cần giữ ít nhất một model bật.
- Mỗi hàng có nút cầm kéo ghi rõ “Kéo” và hướng dẫn giữ nút rồi thả vào vị trí mới. Trong lúc kéo, hàng đích có vạch accent phía trước/sau; vùng kéo và nút lên/xuống tối thiểu 44px. Nút lên/xuống vẫn hỗ trợ thao tác không dùng kéo. Thứ tự tự lưu vào cài đặt AI chung.
- **Dùng dãy ưu tiên Hydrogen** lưu Gemini 4 Hydrogen → Gemini 3.8 Flash → Gemini 3.7 Flash → Gemini 3.5 Flash → Gemma 4 31B → Gemma 4 26B A4B → Gemini 2.5 Flash → Qwen 3.8 27B, đồng thời tắt các model ngoài dãy. Người đọc có thể điều chỉnh dãy sau đó.
- Sau khi lưu danh sách lần đầu, chế độ tự động dùng các model đang bật từ trên xuống. Trước lần lưu đó, app dùng cài đặt ưu tiên cũ. Chế độ cố định tiếp tục dùng model đã chọn. Dịch kết hợp áp dụng dãy cho nửa đầu và dùng model Lite riêng cho nửa sau.
- Cài đặt danh sách nằm trong IndexedDB tại `ai-fallback-settings` và đồng bộ giữa các thiết bị qua `/api/state` (`kind: 'ai-fallback'`). Việc đổi thứ tự hoặc công tắc giữ lại các bản dịch chương đã hoàn tất đủ điều kiện dùng lại.

## Tham khảo và áp dụng

- [React Spectrum: ví dụ TableView sắp xếp bằng kéo thả](https://github.com/adobe/react-spectrum/blob/main/packages/%40react-spectrum/s2/stories/TableView.stories.tsx) dùng thứ tự đích để cập nhật collection. Ứng dụng áp dụng ý tưởng reorder danh sách theo vị trí thả bằng pointer events, không thêm thư viện; bổ sung nút lên/xuống để hỗ trợ thao tác khác.
- [Atlassian Pragmatic drag and drop](https://github.com/atlassian/pragmatic-drag-and-drop) cung cấp visual drop indicator riêng cho trải nghiệm reorder. Ứng dụng áp dụng vạch accent trước/sau hàng đích để người kéo thấy vị trí thả; chỉ dùng CSS/pointer hiện có, không thêm dependency.
- [shadcn/ui Card](https://github.com/shadcn-ui/ui/blob/main/apps/v4/registry/new-york-v4/ui/card.tsx) ghép surface và foreground theo token ngữ nghĩa. Áp dụng điều chỉnh UI: dùng lại token surface/inset/border/accent của app cho nền hàng, chữ và điều khiển thay vì nền trắng cố định; thu gọn hàng để giảm chiều dài trang.
- [shadcn/ui Forms](https://github.com/shadcn-ui/ui/blob/main/skills/shadcn/rules/forms.md) dùng switch cho cài đặt bật/tắt. App dùng lại mẫu checkbox có `role="switch"` trong bảng Dịch AI của Reader.
- [Danh sách model Gemini API](https://ai.google.dev/gemini-api/docs/latest-model) và [ghi chú phát hành](https://ai.google.dev/gemini-api/docs/changelog) xác nhận ID `gemini-4-hydrogen` và Free Tier. App dùng luồng Gemini và key hiện có.

## Kiểm tra và giới hạn

- Cập nhật 17/11/2026. Build đạt. Unit và workerd 41/41, gồm HTTP request Hydrogen đến đúng endpoint với upstream giả lập. Lượt unit rộng hơn có 8 lỗi đã có trong log nền `.dsh-tmp/txt-parts-full.log`.
- Preview Edge desktop và Android mô phỏng đạt 2/2 cho dãy Hydrogen. Production sau khi đồng bộ CDN đạt 2/2 cho dãy mới và 4/4 cho các ca chọn model cố định/hủy retry có sẵn. Ca mới xác nhận bật/tắt qua reload, đúng dãy, mô phỏng Hydrogen 503 và bỏ qua 3.8 đã tắt, giữ bản dịch hoàn tất sau khi tắt 3.7, và trạng thái công tắc trong Trắng/Giấy/Tối. Toàn bộ API trong browser smoke được chặn hoặc giả lập.
- Production Pages `9ce723de` (rollback `7b010519`), Worker AI `960a7aa3` (rollback `2709f876`). JS/CSS trên trang chính khớp SHA-256 của bản build. Log `.dsh-tmp/hydrogen-{build-final,targeted,preview-final,production-final,worker-deploy,pages-deploy}.log`. Chưa gọi Google bằng key production và chưa thử Android thật.

### Bản triển khai thứ tự ban đầu

- `npm.cmd run build`: PASS sau cập nhật style. Lần chạy cần đặt `TEMP`/`TMP` riêng trong `.dsh-tmp` vì Windows chặn esbuild xóa thư mục tạm mặc định; hai lần chạy ở thư mục tạm mặc định thất bại ở bước dọn temp sau khi transform.
- Local preview Edge 663×854, dark theme: ảnh xác nhận tay nắm “Kéo”, nút mũi tên đủ lớn, vạch thả nhìn thấy. Mô phỏng thao tác trên DB IndexedDB tạm: kéo Gemini 3.8 Flash từ hàng 1 xuống hàng 4 đổi đúng thứ tự và tự lưu. Chưa kiểm tra Android thật.
- Deploy Cloudflare Pages production `591d1c98` (rollback `515c628c`), nhánh `master`; deployment chứa toàn bộ `dist` từ working tree có thay đổi khác ngoài phạm vi.
- Production smoke chỉ đọc: `/settings/ai` trả HTTP 200; bundle có hướng dẫn giữ nút kéo, stylesheet có drop marker và vùng điều khiển 44px. Thao tác kéo được mô phỏng ở local preview, chưa kiểm tra trực tiếp trên production hoặc Android.
