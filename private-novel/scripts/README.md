# Scripts kiểm tra và vận hành

Chạy từ thư mục `private-novel/`. Các script giữ nguyên đường dẫn để không làm hỏng lệnh và tài liệu cũ. Không chạy toàn bộ thư mục: một số script gọi dịch vụ thật hoặc sửa dữ liệu cloud.

## Tra theo mục đích

| Nhóm tên | Dùng khi nào |
|---|---|
| `run-tests.mjs`, `hash-password.mjs`, `publish-android-release.mjs`, `publish-stv17-release.mjs`, `android-dictionaries.ts` | 5 script cốt lõi nối trực tiếp với `package.json` (`test`, `test:watch`, `test:e2e`, `auth:hash`, `android:release:*`, `stv17:release`) và `vite.config.ts`; giữ cố định tại gốc `scripts/` |
| `smoke-*-production.mjs` | Kiểm luồng sau triển khai còn tham chiếu; đọc route mock, URL, fixture và cleanup của đúng script trước khi chạy |
| `smoke-cloud-local.mjs`, `smoke-dictionary-persistence.mjs` | Kiểm luồng cloud hoặc độ bền từ điển ở môi trường local được cấu hình trong script |
| `benchmark-*.mjs`, `benchmark-*.ts` | Đo Convert/AI, so prompt/model; có thể gọi AI thật và dùng quota |
| `probe-*.mjs`, `retest-*.ts` | Chẩn đoán một giả thuyết hoặc lỗi riêng; không phải suite bắt buộc |
| `measure-tts-gaps.mjs`, `check-tts-*.mjs` | Đo khoảng nghỉ và kiểm luồng TTS |
| `audit-chapter-splits.ts`, `compare-chapter-preview.ts` | Kiểm chia chương/preview |
| `plan-library-import.mjs` | Chuẩn bị nhập thư viện theo cấu hình của script |
| `setup-cloud-device.mjs`, `seed-default-dictionaries.mjs`, `cleanup-cloud-smoke.mjs` | Thao tác thiết bị, từ điển hoặc cleanup; đọc phạm vi dữ liệu trước khi dùng |
| `configure-capcut-session.mjs` | Kiểm file phiên cục bộ; chỉ gửi vào Pages secret khi có `--publish`; không nhận cookie qua chat/Git |
| `smoke-capcut-runtime.mjs`, `smoke-album-names-runtime.mjs` | Regression workerd/D1 cục bộ có upstream/fixture cô lập; đọc script trước khi chạy |
| `prepare/export/pack/profile-server-convert-probe.mjs`, `lib/server-convert-{cases,corpus}.mjs` | Chuỗi chuẩn bị/đóng gói/đo corpus Convert và module thư viện dùng chung; dữ liệu đầu ra nằm ngoài Git, không chạy nối tiếp tự động |
| `smoke-server-convert-worker.mjs`, `benchmark-server-convert-remote.mjs` | Kiểm/đo Worker Convert; phân biệt cấu hình local và remote, không gọi remote chỉ để lưu Git |
| `sql/rollback-catalog-meta.sql` | SQL rollback cho migration `0024_catalog_meta.sql` (tham chiếu từ [AI-LOG-M0.md](../docs/AI-LOG-M0.md)) |
| `archive/` | 25 script smoke/benchmark một lần không còn tham chiếu ở `package.json`, CI, test hay tài liệu hiện hành (22 `smoke-*-production.mjs` + `benchmark-ai-hybrid-cold.ts`, `benchmark-ai-models.ts`, `summarize-ai-model-benchmark.mjs`); giữ lại để tham khảo lịch sử |

Các file `.ts` không có chung một runner trong `package.json`; dùng lệnh đã ghi trong tài liệu của tính năng và kiểm imports/env trước khi chạy. Không suy ra rằng mọi script chạy được bằng cùng một lệnh `node`.

## Lệnh thường dùng

```powershell
npm.cmd run dev
npm.cmd test -- tests/reader-route.test.ts
npm.cmd run build
npm.cmd run test:e2e -- e2e/tts-resume.spec.ts --workers=4 --reporter=line
```

Chọn lệnh theo mức rủi ro; không bắt buộc chạy cả bốn. `build` tạo `dist/`, không deploy. CI hiện được định nghĩa ở [ci.yml](../../.github/workflows/ci.yml).

### Tránh treo E2E và lỗi Temp trên Windows/OneDrive

- **Build**: nếu `vite build` báo `Access is denied` trong `AppData\Local\Temp\esbuild-*`, đặt `$env:TEMP = (Resolve-Path ".dsh-tmp\t").Path; $env:TMP = $env:TEMP` trước khi chạy `npm.cmd run build`.
- **E2E nhanh (15–30 giây)**: `vite dev` mặc định có thể bị treo `page.goto('/')` do `pdfAssets()` và file watcher trên OneDrive. Khi chạy E2E cục bộ:
  1. Dùng config Vite tạm trong `.dsh-tmp/` với `cacheDir: '.dsh-tmp/e2e-vite-cache'`, `server: { host: '127.0.0.1', port: 5189, strictPort: true, watch: { ignored: ['**/*'] } }` (bỏ `pdfAssets()` nếu ca test không dùng PDF), hoặc dùng `vite preview` khi test không gọi `import('/src/...')`.
  2. Khi sửa giao diện/locator, chạy thử đúng ca bị ảnh hưởng với `-g "<tên ca>" --project=chromium` trước; khi xanh mới chạy đủ file trên cả `chromium` và `android-layout`.

Production nghe sách dùng cờ **không phải secret** `VITE_TTS_GATEWAY=capcut-v2` lúc build. Build mặc định giữ gateway cũ để tương thích regression; không dùng nhầm artifact mặc định để triển khai CapCut. Hướng dẫn phiên, build và smoke: [CAPCUT-TTS-SETUP.md](../docs/CAPCUT-TTS-SETUP.md). Chỉ lưu Git không cần build lại hoặc deploy server.

## Lưu output

```powershell
New-Item -ItemType Directory -Force .dsh-tmp/my-task | Out-Null
npm.cmd run build *> .dsh-tmp/my-task/build.log
```

Kiểm exit code và phần lỗi liên quan; giữ log thất bại để truy nguyên. Fixture smoke dùng dữ liệu tổng hợp cô lập. Kết quả Android layout phải ghi rõ là giả lập, không gọi là đã kiểm khóa màn hình Android thật.

[Bản đồ code](../src/README.md) · [Chỉ mục tài liệu](../docs/README.md) · [Quy tắc dự án](../../AGENTS.md)

## Thư mục tạm của kiểm thử

`npm test`, `npm run test:watch` và `npm run test:e2e` chạy qua [run-tests.mjs](run-tests.mjs). Mỗi lượt có một thư mục riêng cho `TEMP`, `TMP` và `TMPDIR`. Trên Windows, thư mục mặc định nằm dưới `.dsh-tmp/t` để giữ đường dẫn ngắn cho workerd. Có thể đặt `PRIVATE_NOVEL_TEST_TEMP_ROOT` thành một đường dẫn tuyệt đối khi cần.

Trình chạy đợi Vitest hoặc Playwright thoát rồi xóa thư mục của lượt đó, kể cả khi lệnh test trả lỗi. Nếu lượt trước bị tắt cưỡng bức và để lại thư mục, lệnh test tiếp theo sẽ báo đúng đường dẫn và dừng. Kiểm tra các tiến trình test đã thoát rồi dọn đúng thư mục được báo trước khi thử lại. Với `test:watch`, việc dọn diễn ra khi thoát chế độ theo dõi.

Kiểm tra trên Windows ngày 09/11/2026 gồm 36 ca với Miniflare, hai ca tải dữ liệu thử khoảng 40 và 65 MiB, một lệnh trả lỗi, một thư mục mồ côi mô phỏng và lệnh liệt kê Playwright. Các lượt đã chạy để lại 0 thư mục tạm. Build thành công với TEMP/TMP cô lập. Thay đổi áp dụng cho quy trình kiểm thử cục bộ. Cơ chế dựa trên [sự kiện `close` của Node.js](https://nodejs.org/api/child_process.html#event-close) và [xóa có thử lại bằng `fs.promises.rm`](https://nodejs.org/api/fs.html#fspromisesrm-path-options).
