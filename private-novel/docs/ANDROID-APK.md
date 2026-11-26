# Thư Phòng trên Android

## Bản cài đặt và tự cập nhật

APK dùng giao diện React/Vite hiện có và lưu dữ liệu trên thiết bị. Có thể mở app, nhập TXT/EPUB và Convert khi mất mạng. Lần dùng Convert đầu, app tự chuẩn bị 7 từ điển chuẩn từ tệp trong APK. Việt Phrase, Hán Việt, bảng chương và bảng số có chỉ mục PackedIndex v2 biên dịch sẵn. Từ điển tự nhập, Name theo truyện và nghĩa Việt Phrase ưu tiên tiếp tục dùng engine hiện tại.

App dùng cùng Kho chung, `/api/state` và kho prompt với web. Sách hiện trong danh mục và được tải khi người dùng chọn. Name, cài đặt được hỗ trợ và vị trí đọc/nghe dùng quy tắc đồng bộ, kiểm phiên bản và xử lý xung đột hiện hành. Khi dùng Kho chung công khai hiện tại, app tự kết nối. Nếu chuyển kho sang xác thực thiết bị, chỉ hiện ô nhập liên kết sau khi máy chủ yêu cầu quyền.

Nút Back của Android quay lại trong lịch sử ứng dụng hoặc thu app về nền tại màn hình đầu. **Giữ sáng màn hình khi đọc** là tùy chọn theo thiết bị trong **Cài đặt hiển thị** của Reader.

### Cơ chế tự cập nhật phiên bản mới

Ứng dụng hỗ trợ hai mức cập nhật qua API `/api/app/update` trên chính Cloudflare Pages + R2 `thu-phong-library` (`app-releases/v1/manifest.json`), không thêm dịch vụ hay thư viện bên ngoài:

- **Cập nhật nhanh giao diện/code (OTA ~1,96 MB):** Chỉ đóng gói phần web (`index.html`, `assets/*` trừ từ điển chuẩn và `pdfjs`). Khi gói OTA hoạt động, `MainActivity` + `OtaBundleManager` dùng `Bridge.setServerBasePath()` và fallback an toàn từ `assets/public/` cho `/assets/dictionaries/*` và `/pdfjs/*` trên cả WebView lẫn Dedicated Web Worker. Mọi lượt tải kiểm tra đúng dung lượng + `SHA-256`, giải nén có chặn Zip Slip/Zip Bomb, rồi chờ React gọi `confirmBundleReady()` sau khi mount. Nếu khởi động lỗi hoặc treo quá 12 giây, watchdog native tự hoàn tác về bản ổn định trước đó (hoặc bản gốc trong APK) và ghi nhận `failedBundleId` để tránh vòng lặp cài lại.
- **Cập nhật file APK trực tiếp trong app (~38,9 MB):** Kích hoạt khi `manifest.apk.versionCode` lớn hơn `versionCode` đang cài (khi có thay đổi phần Android native hoặc bộ từ điển chuẩn). Plugin `AppUpdater` tải APK về `cache/updates/update.apk`, kiểm tra `SHA-256`, hướng dẫn cấp quyền *Cài ứng dụng không rõ nguồn gốc* nếu Android yêu cầu (giữ nguyên file đã tải để bấm **Cài đặt ngay** không phải tải lại), rồi mở trình cài đặt hệ thống qua `FileProvider`.
- **Giao diện người dùng:** Kiểm tra nền sau khi mở app (ẩn nếu mất mạng) và hiện thông báo gọn ở Tủ sách khi có bản mới; quản lý đầy đủ trong **Cài đặt → Thông tin → Cập nhật ứng dụng** (kèm nút **Về bản gốc trong APK** khi đang chạy OTA).

## Ký bản phát hành và build

Yêu cầu Node.js 20+, JDK 21, Android SDK Platform 35 và Android SDK Build Tools. Máy cài cần Android System WebView 116 trở lên.

- **Khóa ký release cố định:** Lưu cục bộ ngoài Git tại `%LOCALAPPDATA%\ThuPhongAndroidTools\thuphong-release.jks` cùng `release-signing.properties` (chỉ cấp quyền user hiện tại; có thể ghi đè đường dẫn qua biến môi trường `THU_PHONG_SIGNING_PROPS`). Vì chuyển từ bản `debug` thử nghiệm sang khóa `release` cố định, thiết bị đang cài bản debug `v0.1.0` cần gỡ 1 lần trước khi cài `v0.2.0` release; các bản release từ `v0.2.0` trở đi sẽ cài đè giữ nguyên toàn bộ dữ liệu.
- **Nguồn phiên bản:** `android/app/version.properties` (`versionCode`, `versionName`, `bundleId`) dùng chung cho Gradle, Vite build Android và script phát hành.

Lệnh từ `private-novel/`:

```powershell
# Phát hành bản cập nhật nhanh OTA (~1,96 MB) khi chỉ sửa giao diện/JS/TS:
npm.cmd run android:release:ota -- --bundle-id 0.2.1-20261126 --version-name 0.2.1 --notes "Mô tả thay đổi" --upload

# Phát hành bản APK release đầy đủ khi đổi phần Android native hoặc từ điển chuẩn
# (tăng versionCode/versionName/bundleId trong android/app/version.properties trước):
npm.cmd run android:release:apk -- --notes "Mô tả thay đổi" --upload
```

Bỏ `--upload` để build và kiểm tra cục bộ trong `.dsh-tmp/android/` mà chưa đẩy lên R2. Khi có `--upload`, script đẩy file nhị phân lên R2 trước rồi mới ghi `app-releases/v1/manifest.json` sau cùng.

## Nguồn tham khảo mã mở

- [ionic-team/capacitor](https://github.com/ionic-team/capacitor) (`Bridge.java`, `WebViewLocalServer.java`, `BridgeWebViewClient.java`, `PluginCall.java`): đối chiếu trực tiếp mã nguồn Capacitor 7.6.10 cài trong repo để dùng `Bridge.Builder.setServerPath()`, tránh race trên trường `WebViewLocalServer.isAsset`, chặn fallback cho cả `WebViewClient` lẫn `ServiceWorkerClient`, và xử lý `Number`/`Integer` khi đọc `bytes`/`versionCode` thay cho `PluginCall.getLong()`.
- [Capgo `@capgo/capacitor-updater`](https://github.com/Cap-go/capacitor-updater): tham khảo mẫu `notifyAppReady()` + tự hoàn tác khi bundle mới không khởi động được; tự triển khai gọn bằng Java thuần không thêm dependency.
- [Tài liệu Android FileProvider & REQUEST_INSTALL_PACKAGES](https://developer.android.com/reference/androidx/core/content/FileProvider): dùng `content://` URI từ `cache-path` riêng (`updates/`) và kiểm tra `canRequestPackageInstalls()`.

## Kết nối và phạm vi

Pages nhận yêu cầu API từ WebView `https://app.thu-phong.local` khi `ANDROID_APP_API=1` (bao gồm `/api/app/update` và `/api/app/update/{apk,ota}/{sha256}`). Release APK chỉ chấp nhận URL tải từ `https://thu-phong-private.pages.dev/api/app/update/...` (HTTPS bắt buộc, không theo redirect); bản debug chỉ mở thêm `127.0.0.1`/`localhost` cho kiểm thử cô lập. Các endpoint vẫn đi qua `handleCloudDeviceAuth`, giới hạn kích thước và kiểm toàn vẹn hiện hành.

## Kiểm chứng 26/11/2026

- **Đợt 7 (OTA `v0.3.3` · `0.3.3-20261126` — Giữ bền vững chương AI + 3 chương prewarm khi thoát/vào lại app & mở rộng lịch sử prewarm):**
  - Sửa `ai-reading.ts`, `epub-ai.ts`, `background-ai-manager.ts`: thêm `cancelPendingExcept(..., maxCompleted=16)` giữ nguyên các chương đã hoàn thành + `resultFacts` + `workId` trong RAM khi thoát/chuyển chế độ; `Reader.tsx` đợi nạp xong `db.progress` (`progressLoadedBook`) mới gọi `onReaderNonAiMode` và giữ ổn định tham chiếu `aiBufferTier`; `App.tsx` gọi `navigator.storage.persist()`; gộp cả cập nhật `AiPanel` hiển thị đủ lịch sử chia phần prewarm (`+1..+3`) và bỏ `Cấu hình thực dùng`.
  - Tối ưu `ai-reading-cache.ts`, `ai-completed-reuse.ts`, `ai-job.ts`: nâng `AI_CACHE_READ_MS` (`5000ms`), `AI_CACHE_WRITE_MS` (`8000ms`), bỏ `splitParts` khỏi `completedAiIdentity`, gom 3 lần quét bảng trong `writeAiReadingCache` còn 1 lần, dùng `'readonly'` cho `readAiParts` + fallback đọc cache, thêm `contentKeyIndex` `O(1)`.
  - Build web (`VITE_TTS_GATEWAY=capcut-v2`) & OTA `--mode android`: `Thu-Phong-ota-0.3.3-20261126.zip` (`1.992.417` byte, `minNativeVersionCode=3`, SHA-256 `1cb46f8e53376d3322936cbd02ba9d682c906defc5b5c703cc79af9f7ac23bd0`), đẩy lên R2 và deploy Pages `8859a1b8` (rollback `49f26b92`); xác minh live `GET /api/app/update` và `HEAD` OTA HTTP 200 khớp `1.992.417` byte + SHA-256.
  - **Giới hạn:** Chưa kiểm trực tiếp cập nhật OTA và đóng/mở lạnh trên điện thoại Android vật lý (đã kiểm luồng rời Reader + reload toàn trang qua `--repeat-each=3` 6/6 trên Chromium + Pixel 7 giả lập).
- **Đợt 6 (OTA `v0.3.2` · `0.3.2-20261126` — Thiết kế lại giao diện di động & Trình đọc):**
  - Hợp nhất hệ token [`tokens.css`](../src/shared/styles/tokens.css) (`Trắng`/`Giấy` `#475a34` AA/`Tối`), thanh điều hướng đáy di động 3 mục tự ẩn khi mở chi tiết truyện hoặc bàn phím ảo (`visualViewport`), thẻ `RecentReadCard` + thanh tiến độ bìa `3px` (tách biệt Tủ sách và `/phong-toi`), `BookBottomBar` ghim đáy + đảo chiều mục lục + nhãn offline `AI`/`♪` cho 60 dòng đang xem, 5 nút tròn chọn nền đọc (`Trắng`, `Giấy`, `Xanh dịu` `#d5e8d4`, `Tối dịu`, `OLED` `#000000`), Bottom Sheet & thanh công cụ đáy Reader kèm hẹn giờ tắt nghe sách (`15p/30p/60p/Hết chương`) và khóa kéo tải lại `[data-ptr-block]`.
  - Build web & OTA `--mode android`: `Thu-Phong-ota-0.3.2-20261126.zip` (`1.980.935` byte, `minNativeVersionCode=3`, SHA-256 `9f672b2c20831aa4f81349502040e09a9a77f13b76db0f25e69def0629136ce6`), đẩy lên R2 và deploy Pages `d72c75d3` (rollback `843bf787`). Xác minh live `/api/app/update` HTTP 200 (`apk v0.3.0` + `ota 0.3.2-20261126`), `HEAD` OTA khớp `1.980.935` byte + SHA-256 và smoke Playwright cô lập cloud trên production đạt.
  - **Giới hạn:** Kiểm chứng bố cục/chạm qua mô phỏng Pixel 7 & `320×524`; chưa kiểm trực tiếp trên điện thoại Android vật lý trong lượt này.
- **Đợt 5 (OTA `v0.3.1` · `0.3.1-20261125` — Kéo xuống tải lại trang `AndroidPullToRefresh` & nút `↻ Tải lại ứng dụng`):**
  - Thêm `AndroidPullToRefresh.tsx` + `pull-to-refresh.css` (chỉ bật khi `isAndroidApp`, kéo xuống ở đỉnh trang ≥68px để reload, bỏ qua khi kéo trong ô nhập/dialog/vùng cuộn con, tự chặn và báo nếu đang dịch AI hoặc tải offline) và nút **↻ Tải lại ứng dụng** trong `AppUpdatePanel.tsx`.
  - Build web & OTA `--mode android`: `Thu-Phong-ota-0.3.1-20261125.zip` (`1.973.443` byte, `minNativeVersionCode=3`, SHA-256 `7c68912f7581cb4159703718abff9a175350db584c521028cf8b4ddeaf3b4157`), đẩy lên R2 và deploy Pages `843bf787` (rollback `1fbf45ed`). Xác minh live `GET /api/app/update` HTTP 200 (giữ `apk v0.3.0` + `ota 0.3.1-20261125`) và `HEAD` OTA khớp `1.973.443` byte + SHA-256.
  - **Giới hạn:** Chưa kiểm cảm giác vuốt chạm thực tế trên điện thoại Android vật lý.
- **Đợt 4 (APK release `v0.3.0` · `versionCode=3` — Foreground Service `dataSync` chạy nền Dịch AI & Tải offline kèm thông báo tiến độ):**
  - Bổ sung `BackgroundWorkService.java` (`foregroundServiceType="dataSync"`, xử lý `onTimeout` API 35, 2 kênh thông báo tiến độ/kết quả, nút **Dừng** trực tiếp trên thông báo, `PARTIAL_WAKE_LOCK` có thời hạn), `BackgroundWorkPlugin.java` (xin quyền `POST_NOTIFICATIONS` lười trên Android 13+), giữ WebView hoạt động trong `MainActivity.onPause/onStop` khi dịch vụ đang chạy.
  - Build & ký `Thu-Phong-0.3.0-release.apk`: `38.925.547` byte (`versionCode=3`, `versionName=0.3.0`, `bundleId=0.3.0-r3`), `apksigner verify` đạt. SHA-256: `3bb0c1451b7a94248935cbd4471b5f109f6156908c9660b4af3b9a9bd3275305`.
  - Đẩy lên R2 `thu-phong-library` và cập nhật `app-releases/v1/manifest.json` (tự dọn OTA cũ của `versionCode=2`). Xác minh production `GET /api/app/update` HTTP 200 + CORS `https://app.thu-phong.local` và `HEAD /api/app/update/apk/3bb0c145...` khớp `Content-Length`/`X-Content-SHA256`.
  - **Giới hạn:** Chưa chạy kiểm thử trực tiếp Foreground Service và thông báo hệ thống trên điện thoại Android vật lý trong lượt này.
- **Đợt 3 (Xuất bản OTA đầu tiên `v0.2.1` · `0.2.1-20261125` cho tính năng Tải trước offline 100 chương):**
  - Build `--mode android` (`THU_PHONG_OTA_BUILD=1`), gói `Thu-Phong-ota-0.2.1-20261125.zip`: `1.969.692` byte (~1,97 MB, 43 file, không gồm `assets/dictionaries/` và `pdfjs/`), `minNativeVersionCode=2`, `app-build.json` khớp `{"bundleId":"0.2.1-20261125","versionName":"0.2.1","nativeVersionCode":2}`, SHA-256: `2a166406894fbdf55745e330003e779c9888a57be5ca75e429e810607a4ff1df`.
  - Unit `tests/app-release.test.ts` đạt `6/6`. Đẩy file ZIP trước rồi cập nhật `app-releases/v1/manifest.json` lên R2 `thu-phong-library` (giữ nguyên mục `apk` `v0.2.0 / versionCode=2`).
  - Xác minh production: `GET /api/app/update` HTTP 200 + CORS `https://app.thu-phong.local`, `HEAD` & `GET /api/app/update/ota/2a166406...` HTTP 200 khớp `1.969.692` byte + `X-Content-SHA256` + giải nén kiểm `index.html`/`app-build.json`, `OPTIONS` origin lạ trả `403`.
  - **Giới hạn:** Chưa thử áp dụng gói OTA `0.2.1-20261125` trực tiếp trên điện thoại Android thật (cơ chế tải/giải nén/watchdog 12s của native `v0.2.0` đã kiểm ở Đợt 2 trên máy ảo Android 15).
- **Đợt 2 (Tự cập nhật OTA + APK & ký release `v0.2.0`):**
  - APK release đã ký `Thu-Phong-0.2.0-release.apk`: `38.909.594` byte (`versionCode=2`, `versionName=0.2.0`, `bundleId=0.2.0-r2`), `apksigner verify` đạt (1 signer RSA 4096-bit). SHA-256: `5e855f4dff6d201f6aa1f5058e6af72665003064586a91bf788dd2e0dc8e12bc`.
  - Gói OTA kiểm thử `Thu-Phong-ota-0.2.0-ota-check.zip`: `1.960.378` byte (~1,96 MB, đã tách từ điển chuẩn và `pdfjs`).
  - Unit test tập trung `tests/app-release.test.ts`, `tests/android-app-api.test.ts`, `tests/cloud-dictionaries.test.ts`: `34/34` đạt (`exit 0`). Build web (`VITE_TTS_GATEWAY=capcut-v2`) đạt (`index-Bs_ybTLO.js`).
  - Kiểm chứng 8 bước trên máy ảo Android 15 (server HTTP cô lập qua `adb reverse` + CDP WebView): (1) đọc `getAppInfo()` đúng `0.2.0-r2`; (2) từ chối gói OTA sai `SHA-256`; (3) tải, giải nén và kích hoạt thành công gói OTA `1,96 MB`, React tự gọi `confirmBundleReady()`; (4) khi đang chạy OTA, `fetch('/assets/dictionaries/manifest.json')` (7 từ điển), `vp.packed` (`58.773.616` byte), `pdfjs/cmaps/...` và fetch từ Dedicated Web Worker đều trả HTTP 200 từ assets APK; (5) giữ nguyên OTA sau `force-stop` và mở lại; (6) gói OTA cố ý lỗi bị watchdog 12 giây tự hoàn tác về bản ổn định trước và ghi `failedBundleId`; (7) `resetOtaBundle()` quay về bản gốc trong APK sạch sẽ; (8) `downloadAndInstallApk` xác minh đúng `SHA-256`, lưu cache và trả `permission_required`.
  - Deploy Pages production `1040ea08` (nhánh `master`, rollback `195e07bd`), đối chiếu SHA-256 HTML và `index-Bs_ybTLO.js` khớp `dist/`. Xuất bản `Thu-Phong-0.2.0-release.apk` và `app-releases/v1/manifest.json` lên R2 `thu-phong-library`. Xác minh production `GET /api/app/update` HTTP 200 + CORS `https://app.thu-phong.local`, `HEAD /api/app/update/apk/...` HTTP 200 khớp `Content-Length`/`X-Content-SHA256`, `OPTIONS` từ origin lạ trả 403. Cài và mở lạnh APK release `v0.2.0` trên máy ảo Android 15 thành công (`932 ms`).
  - **Giới hạn:** Chưa thử bấm hộp thoại cài đè APK vật lý trên điện thoại thật; luồng OTA trên production sẽ kích hoạt thực tế khi xuất bản gói `ota` đầu tiên sau `v0.2.0`.
- **Đợt 1 (Khung APK Capacitor `v0.1.0`):** Đã nghiệm thu Convert ngoại tuyến 7 từ điển + 4 PackedIndex v2 trên Android 15 ở chế độ máy bay, đồng bộ Kho chung + `/api/state` trên D1/R2 cô lập và production Pages `8ccfeead`.
