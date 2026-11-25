# Private Novel Reader — quy tắc dự án

## Bắt đầu

- Đọc [HANDOFF.md](HANDOFF.md) nếu chưa có trong ngữ cảnh. Dùng `rg` để tìm phần liên quan trong code và [chỉ mục tài liệu](private-novel/docs/README.md). Chỉ đọc lại khi nội dung đổi và chỉ mở archive khi cần tra lịch sử.
- Sửa nhỏ đi thẳng tới code, diff và kiểm tra phạm vi. Chỉ mở M0 khi thêm khả năng về dung lượng, thao tác hàng loạt hoặc kiến trúc. Audit, refactor ngoài phạm vi và backlog cần yêu cầu riêng.
- Nếu các cách hiểu làm đổi định danh, cách đếm, dữ liệu lưu hoặc kiến trúc, hỏi một câu trước khi làm phần phụ thuộc. Tiếp tục phần độc lập trong lúc chờ. Ví dụ UI không tự cấp phép thêm hạ tầng.
- Giữ output gọn. Lưu log dài rồi lấy tóm tắt, mã thoát và đoạn lỗi liên quan. Chỉ báo tiến độ khi có thay đổi đáng kể.

## Phạm vi và bảo toàn

- App `private-novel/`; Chrome/Edge Windows + Chrome Android; local-first, chỉ nhập truyện được chọn.
- Phân cấp bắt buộc: tác giả (Album) → series (Album con) → truyện → chương. Folder con nằm trong Album cha, không làm phẳng đường dẫn thành các Album ngang hàng; không gộp truyện/chương hay sửa dữ liệu cũ chỉ để đổi cách hiển thị.
- D: chỉ đọc; không sửa/xóa/rename/chạy script/copy/upload/Git. Tham khảo `D:\linh tinh\tm` khi cần, ghi nguồn, không chép nguyên mã/dữ liệu vào app.
- Giữ bytes/SHA/validation/atomicity/cancellation và cloud-delete trước local-delete. Không tự sửa/tái nhập truyện cũ.
- Không PIN/login/AIcode/confirm phụ. AI public dùng secret server; không key trong VITE/bundle/file/Git/log/URL. Chỉ key người dùng cấp; theo chỉ đạo 20/10/2026, dịch chia phần cùng model được dùng tối đa 2 key đồng thời cho các phần khác nhau trong một chương, qua lease/cooldown hiện có. Không tăng fan-out ngoài mức này, không thêm billing/provider.
- TikTok TTS chỉ gateway đã được chấp nhận, không Web Speech fallback/userscript/private proxy. Không tự thêm provider/cloud feature ngoài yêu cầu.
- Dirtytree có nhiều thay đổi cũ: không reset/clean/commit/push tự động; diff đúng phạm vi. Không upgrade deps/Wrangler/compat/paid tier để né lỗi.

## Triển khai

- Lần theo luồng người dùng tới code và test hiện có. Ưu tiên component, hàm và mẫu đã kiểm chứng. Kiểm nguyên nhân trước khi dùng lại một đoạn vá tạm.
- Tra [bản đồ nhập, chia và xuất chương](private-novel/docs/DOCUMENT-CHAPTER-REUSE.md) hoặc [bản đồ thao tác thư viện](private-novel/docs/LIBRARY-ACTION-REUSE.md) theo phạm vi. Cập nhật bản đồ khi đổi phần dùng chung hoặc thêm điểm gọi, ghi rõ màn hình, component và hàm.
- Trước khi làm tính năng hoặc cải tiến, xem nguồn mã mở liên quan, ưu tiên repo chính chủ, tài liệu và mã thật. Chỉ áp dụng phần tương thích với repo và phạm vi đã duyệt. Ghi ngắn khi thiếu nguồn phù hợp hoặc không truy cập được. Nguồn tham khảo không phải bằng chứng nghiệm thu hay quyền thêm dependency, provider hoặc hạ tầng. Với thiết kế và tinh chỉnh Thư phòng, tra [nguồn skill tham khảo](private-novel/docs/SKILLS-REFERENCE.md) theo ưu tiên Matt Pocock → Impeccable → Vercel (thêm Taste Skill khi cần hướng thiết kế mới).
- Khi sửa lỗi có nguy cơ lặp lại, ưu tiên sửa ở nguyên nhân và dùng test sẵn có, kiểu dữ liệu hoặc validation hiện có để kiểm chứng trong phạm vi. Chỉ thêm test khi được yêu cầu hoặc cần giữ một ca hồi quy cụ thể chưa có kiểm tra tương đương. Dành file luật cho ràng buộc dùng chung và quyết định đã chốt.

## Model, agent và review

- Việc đơn giản ưu tiên model tiết kiệm, dùng mức suy nghĩ hiện tại hoặc thấp nếu runtime cho chọn. Nếu không đổi được, giữ cấu hình hiện tại. Chỉ dùng model cao hơn, kể cả Astra, hoặc tăng mức suy nghĩ khi người dùng yêu cầu rõ.
- Mặc định một agent. Chỉ giao việc khi người dùng yêu cầu, tối đa 3 agent gồm agent chính và 2 agent phụ. Giao phạm vi rõ, một người sửa mỗi vùng, chỉ ghi model runtime xác nhận.
- Agent thực hiện tự kiểm tra phần thay đổi. Chỉ làm review độc lập khi người dùng yêu cầu, kể cả thay đổi liên quan dữ liệu.
- Khi lỗi mạng, môi trường hoặc quyền, chẩn đoán trước và thử lại khi có căn cứ. Nếu còn vướng, ghi lỗi cụ thể và bằng chứng còn thiếu.

## Kiểm tra và phát hành

Xác định thao tác, kết quả quan sát được và phạm vi trước khi sửa. Kiểm theo điểm vào thật của phần thay đổi và dùng test sẵn có trước.

| Phạm vi | Kiểm tra |
| --- | --- |
| Chỉ tài liệu | Diff, nội dung và liên kết. |
| CSS, copy, giao diện không đổi logic dữ liệu | Build một lần. Nếu đổi giao diện, kiểm luồng và render desktop/mobile. Nếu đổi màu, kiểm Trắng/Giấy/Tối và các trạng thái bật/tắt, selected, focus, disabled bị ảnh hưởng. E2E hoặc smoke đúng luồng khi cần. |
| Logic nhỏ | Unit tập trung và build. Với UI/import/Worker, chạy đúng E2E liên quan. |
| Database, toàn vẹn import, splitter, backup/restore, auth, secret, cloud-delete hoặc migration | Regression sẵn có, full `npm.cmd test`, build và E2E liên quan. |

- Chạy kiểm tra tập trung, typecheck hoặc build trước full suite và xử lý lỗi kiểm tra rẻ trước. Chạy lượt nặng tuần tự. Sau khi sửa, chỉ chạy lại lượt đạt nếu code ảnh hưởng hoặc còn nghi vấn về điều kiện cần bảo toàn. Dùng `--repeat-each=3` riêng cho ca flaky, race hoặc cancellation.
- HTTP/Worker/gateway cần kiểm request và response qua runtime bị thay đổi. Smoke online dùng dữ liệu tổng hợp, cô lập cloud. Không dùng dữ liệu người dùng làm fixture hay âm thầm ghi dữ liệu thật.
- Chạy từ `private-novel/` qua npm để mỗi lượt có temp riêng và runner dọn khi kết thúc. Windows dùng đường dẫn ngắn dưới `.dsh-tmp/t` (đặt `TEMP`/`TMP` vào `.dsh-tmp/t` khi chạy `build` nếu gặp lỗi quyền esbuild). Xem [cách xử lý lượt bị ngắt và E2E nhanh](private-novel/scripts/README.md).
  - Unit: `npm.cmd test -- tests/<file>.test.ts`. Khi cần watch: `npm.cmd run test:watch`.
  - Build: `npm.cmd run build`.
  - E2E: `npm.cmd run test:e2e -- e2e/<spec>.spec.ts --workers=4 --reporter=line`. Trên Windows/OneDrive, dùng Vite config tạm trong `.dsh-tmp/` tắt `server.watch` (và bỏ `pdfAssets()` khi không kiểm PDF) hoặc chạy trên `vite preview`; chạy đúng ca `-g "<tên ca>" --project=chromium` trước (~15–30s) để bắt lỗi locator sớm rồi mới chạy đủ spec cùng `android-layout`.
- Giữ log lỗi. Bug đã biết dùng `it.fails` với điều kiện đúng và đối chiếu điều kiện khi unexpected pass trước khi bỏ `fails`.
- Thay đổi app mặc định deploy sau khi kiểm tra đạt, rồi xác minh production bằng dữ liệu tổng hợp cô lập cloud. Tuân theo yêu cầu hoãn deploy. Việc chỉ sửa tài liệu dừng ở kiểm tra tài liệu.
- Báo kết quả theo bằng chứng nghiệm thu. Với UI có thể dùng ảnh đúng luồng khi cần. Nêu rõ phần đã kiểm qua unit, build, runtime hoặc production và giới hạn thực tế, ví dụ Android mô phỏng, upstream AI giả lập hoặc dữ liệu thật chưa được xác minh.

## Bàn giao

- Cập nhật tài liệu tính năng hiện có khi phù hợp. Ghi hành vi, nguồn, ý tưởng đã áp dụng, bằng chứng, giới hạn và trạng thái deploy nếu có.
- [HANDOFF.md](HANDOFF.md) giữ trạng thái hiện hành, khoảng 3.500 ký tự tối đa. Bỏ mục đã xong và dẫn chi tiết sang tài liệu tính năng hoặc nhật ký.
- [HANDOFF-LOG.md](HANDOFF-LOG.md) chỉ nối thêm một mục ngắn gồm giờ, AI hoặc model đã xác minh, phạm vi, lý do, điều kiện cần giữ, lệnh/mã thoát/tóm tắt, review nếu có, giới hạn và việc kế tiếp nếu có. Dẫn log dài và bỏ chuỗi suy luận nội bộ.
- [DECISIONS.md](DECISIONS.md) chỉ nối thêm khi đổi quyết định kỹ thuật hay quy trình. Bàn giao bằng cách nối thêm không cần đọc lại log cũ.
