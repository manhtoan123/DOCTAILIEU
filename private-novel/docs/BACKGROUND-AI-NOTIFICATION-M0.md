# Chạy nền & thông báo tiến độ Dịch AI / Tải offline — M0 · 25/11/2026

## Giao diện Tác vụ trên Android · 02/12/2026

- Trong APK, thanh dưới đầu màn hình đưa người dùng đến bảng **Tác vụ**. Bảng theo dõi dịch chương được chọn và tải trước bản dịch AI để đọc offline. Ở Reader và chi tiết truyện đang tải, tiến độ của chính tác vụ đó nằm trong công cụ tương ứng.
- Bảng đọc trạng thái phiên hiện tại từ `backgroundAiChannel`. **Mở chương** nối vào lượt dịch đang chạy. **Đọc ngay** mở bản AI đã xong. **Xem tải offline** mở thẳng bảng tải của truyện. **Dừng** áp dụng cho từng việc, giữ các chương offline đã hoàn tất. **Đóng** và Back chỉ thu bảng, còn **Ẩn** bỏ trạng thái kết quả.
- Giao diện dùng token của Thư Phòng, mở bảng ở mép dưới và dùng nút quay lại trong `back-stack`. Dùng `dialog.showModal()` để giới hạn tương tác trong bảng và trả focus về thanh khi đóng. [Mẫu bảng dưới Android](https://developer.android.com/develop/ui/compose/components/bottom-sheets) · [Hành vi `dialog` trong HTML](https://html.spec.whatwg.org/multipage/interactive-elements.html#the-dialog-element)

## Mục tiêu & phạm vi

- **Khi đang dịch AI một chương trong Reader** hoặc **đang chạy Tải trước offline (tối đa 100 chương + Audio TTS)**:
  1. **Thoát khỏi màn hình hiện tại trong app** (về Tủ sách, Phòng tối, Thông tin truyện hoặc Cài đặt): tác vụ tiếp tục chạy bình thường, lưu kết quả hoàn chỉnh vào IndexedDB (`ai-reading-cache` / `thu-phong-offline-v1`), hiển thị thanh trạng thái tiến độ trực tiếp trong app (có nút mở lại đúng chương/truyện và nút **Dừng**). Nếu quay lại đúng chương đang dịch, Reader tự nối tiếp luồng đang chạy mà không gửi trùng request AI.
  2. **Thoát app Android ra màn hình chính / chuyển sang ứng dụng khác / tắt màn hình**: Android Foreground Service (`BackgroundWorkService`, loại `dataSync`) giữ tiến trình và kết nối mạng tiếp tục chạy ổn định, hiển thị thông báo tiến độ liên tục trên thanh trạng thái Android (có thanh tiến độ, tên truyện/chương, bước dịch AI hoặc tải Audio, nút **Dừng** ngay trên thông báo, chạm vào thông báo quay lại app). Khi hoàn tất hoặc gặp lỗi lúc đang ở nền, hiện thông báo kết quả một lần và tự tắt Foreground Service + giải phóng `WakeLock`.

## Kiến trúc & ràng buộc

- **Quản lý tác vụ dùng chung ([background-ai-manager.ts](../src/features/ai/services/background-ai-manager.ts)):**
  - Nâng `AiReadingSession`, `EpubAiSession` và `sharedAiControl` của Reader lên singleton mức module để lượt dịch chương hiện tại không bị hủy khi component `Reader` unmount.
  - Giữ nghiêm ngặt trần tối đa 1 chương đang dịch nền (tối đa 2 key đồng thời chia phần theo lease/cooldown hiện hành): rời Reader sang màn hình khác hoặc đọc truyện khác ở bản gốc/Convert thì giữ chương đang dịch; chuyển sang dịch AI chương khác hoặc bấm **Dừng** (trong Reader, thanh thông báo app hoặc nút Dừng trên thông báo Android) sẽ hủy ngay lượt cũ.
  - Theo dõi đồng thời `offlinePreloadManager` (Giai đoạn 1 Dịch AI → Giai đoạn 2 Tải Audio) và đồng bộ trạng thái sang Android native (`BackgroundWorkPlugin`) + thanh tiến độ [BackgroundActivityBanner](../src/features/ai/components/BackgroundActivityBanner.tsx) trong `App.tsx`.
- **Android Native Foreground Service (API 23–35, không thêm dependency ngoài):**
  - Khai báo `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `POST_NOTIFICATIONS`, `WAKE_LOCK` và `<service android:name=".BackgroundWorkService" android:exported="false" android:foregroundServiceType="dataSync" />` trong `AndroidManifest.xml`.
  - Hai kênh thông báo riêng: `thu_phong_bg_progress` (`IMPORTANCE_LOW`, im lặng cho tiến độ liên tục) và `thu_phong_bg_done` (`IMPORTANCE_DEFAULT`, báo khi xong/lỗi lúc app ở nền).
  - Tuân thủ Android 14/15 (`targetSdkVersion = 35`): truyền `ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC` cho `startForeground()`, xử lý `onTimeout(startId, fgsType)` bắt buộc trên Android 15 (dừng gọn, giải phóng `WakeLock`, báo lại JS), bắt `ForegroundServiceStartNotAllowedException` để không crash, dùng `PARTIAL_WAKE_LOCK` có thời hạn tự nhả và luôn giải phóng trong `onDestroy()`.
  - Xin quyền `POST_NOTIFICATIONS` (Android 13+) lười một lần khi người dùng bắt đầu dịch AI hoặc tải offline (không hiện popup lúc mở app).
  - Vì bổ sung mã native Java + Manifest, tăng `android/app/version.properties` lên `versionCode=3`, `versionName=0.3.0`, `bundleId=0.3.0-r3` để phát hành APK release cài đè (cùng khóa ký RSA cố định).

## Nguồn tham khảo mã mở

- [Android Developers — Foreground service types (`dataSync`) & Android 15 `onTimeout`](https://developer.android.com/develop/background-work/services/fgs/service-types): yêu cầu bắt buộc `foregroundServiceType="dataSync"`, quyền `FOREGROUND_SERVICE_DATA_SYNC`, hạn mức 6 giờ/24 giờ trên Android 15 và xử lý `onTimeout()`.
- [ionic-team/capacitor 7.6.10](https://github.com/ionic-team/capacitor) (`BridgeActivity.java`, `Bridge.java` cài trong repo): đối chiếu vòng đời `onPause()` / `onStop()` (`shouldKeepRunning()`) để giữ WebView JS timers/mạng hoạt động cùng Foreground Service khi app xuống nền.

## Kết quả kiểm chứng (25/11/2026)

- **Web & dùng chung:**
  - Unit (`tests/background-ai-manager.test.ts` 4/4, `tests/offline-preload.test.ts` 9/9, `tests/app-release.test.ts` 6/6, `tests/ai-reading-cache.test.ts` 29/29, `tests/ai-reading-progress.test.ts` 23/23): đạt toàn bộ (**71/71**).
  - Build web (`VITE_TTS_GATEWAY=capcut-v2 npm.cmd run build`): đạt (`dist/assets/index-D7YiGYGW.js`, `sw.js` có `notificationclick`).
  - E2E (`e2e/background-ai-continue.spec.ts`, `e2e/offline-preload.spec.ts`, `e2e/ai-reading-progress.spec.ts`): `chromium` **11/11**, `android-layout` **2/2**, `--repeat-each=3` cho ca rời Reader giữa chừng **3/3** (3 theme Trắng/Giấy/Tối, không tràn ngang).
  - Deploy Pages **`1fbf45ed`** (rollback `498b34c0`): `https://thu-phong-private.pages.dev/` HTTP 200, SHA-256 `index-D7YiGYGW.js` khớp `b3327e17...f41862`; smoke production cô lập cloud đạt **2/2** (`prod-bg-desktop-edge` + `prod-bg-pixel7-emulated`, `ch1Calls=1`, overflow `0px`).
- **Android APK release `v0.3.0` (`versionCode=3`, `bundleId=0.3.0-r3`):**
  - Build & ký `Thu-Phong-0.3.0-release.apk` (`38.925.547` byte, RSA 4096-bit, `apksigner verify` đạt), SHA-256 `3bb0c1451b7a94248935cbd4471b5f109f6156908c9660b4af3b9a9bd3275305`.
  - Đẩy lên R2 `thu-phong-library` (`app-releases/v1/apk/3bb0c145...apk` + `manifest.json`), xác minh `GET /api/app/update` HTTP 200 + CORS `https://app.thu-phong.local` và `HEAD /api/app/update/apk/3bb0c145...` khớp dung lượng + `X-Content-SHA256`.
- **Giới hạn thực tế:**
  - Chưa thử chạy Foreground Service `BackgroundWorkService` và thao tác bấm nút **Dừng** trên thanh thông báo Android trên điện thoại thật / máy ảo trong lượt này (đã biên dịch, ký và xác minh APK `targetSdk=35`).
  - Trên Web (kể cả khi đặt Chrome Không hạn chế pin), trình duyệt vẫn không mở được Android Foreground Service và có thể đóng băng tab ẩn sau vài phút tắt màn hình; thông báo Web chỉ hiển thị khi người dùng bấm **Bật thông báo nền** và cấp quyền `Notification`.

## Cập nhật 26/11/2026 — Dịch sẵn AI (`+1..+3` chương) chạy nền qua Foreground Service (Pages `19ae08bc` + OTA `v0.3.5`)

- **Phạm vi JS/TS (không đổi APK/Java, giữ `minNativeVersionCode=3`):**
  - [`src/core/background-work.ts`](../src/core/background-work.ts): mở rộng `BackgroundWorkPayload['taskKind']` thêm `'prewarm'` (kết hợp `'both'` khi chạy cùng `offlinePreloadManager`); `BackgroundWorkPlugin.java` đã chuyển tiếp nguyên chuỗi `taskKind` nên OTA có hiệu lực ngay trên APK `v0.3.0`.
  - [`src/features/ai/services/background-ai-manager.ts`](../src/features/ai/services/background-ai-manager.ts): quản lý vòng đời `prewarm` qua `startPrewarmTask`, `updatePrewarmTarget`/`updatePrewarmModel`/`updatePrewarmProgress`/`updatePrewarmReady`/`updatePrewarmRetry`, `finishPrewarmTask`, `deferPrewarmCleanup` (`PREWARM_HANDOFF_MS = 1500` ms giữ cầu nối qua nhịp retry/đổi chương) và `expectPrewarm` (`CHAPTER_HANDOFF_MS = 2000` ms handoff liền mạch từ chương hiện tại sang `+1..+3` để không ngắt/bật lại Foreground Service ở nền Android 12+). Cache hit không khởi động FGS; `document.title` cập nhật `[AI sẵn r/n]`.
  - [`src/features/reader/components/Reader.tsx`](../src/features/reader/components/Reader.tsx): gắn `backgroundAiManager` vào `runAiPrewarmQueue` và tự hủy prewarm khi bấm **Dừng chương sau**, tắt toggle **Dịch sẵn chương kế tiếp**, bấm **↻ Dịch lại**, rời Reader (`onReaderLeave`, vẫn giữ tác vụ chương hiện tại đang chạy) hoặc đổi sang chế độ không-AI trên cùng truyện (`onReaderNonAiMode`). Nút **Dừng** trên thông báo Android (`stopRequested` với `taskKind` `'prewarm'`/`'both'`/`'all'`/`'timeout'`) hủy prewarm gọn và vẫn giữ tác vụ tải trước offline nếu đang chạy song song.
- **Bằng chứng kiểm chứng:**
  - Vitest trọng tâm 8 file (`tests/background-ai-manager.test.ts` 9/9, `ai-prewarm-queue` 10/10, `ai-translation-store` 8/8, `ai-reading-cache` 30/30, `ai-buffer-tier` 6/6, `offline-preload` 9/9, `ai-reading-progress` 23/23, `ai-retranslate` 3/3): **98/98** đạt.
  - Build Web (`VITE_TTS_GATEWAY=capcut-v2 npm.cmd run build`): đạt (`dist/assets/index-Die9MjBq.js`).
  - E2E (`e2e/background-ai-continue.spec.ts` + `e2e/ai-persistent-cache.spec.ts` trên `chromium` + `android-layout`): **20/20** đạt; `--repeat-each=3` cho `e2e/background-ai-continue.spec.ts`: **30/30** đạt.
  - Production Pages `19ae08bc` (khớp HTML & SHA-256 `405a564e...`) + OTA `0.3.5-20261126` (`Thu-Phong-ota-0.3.5-20261126.zip`, `2.007.480` byte) + smoke production cô lập cloud trên desktop `1280×800` & Pixel 7 `412×915` đạt (`aiCallsTotalMain=4`, `[AI sẵn 0/3]` → `[AI sẵn 1/3]`, reload 0 request thừa, Stop sạch, 3 theme không tràn ngang).
- **Giới hạn:** Chưa kiểm trực tiếp vòng đời Android Foreground Service khi tắt màn hình / bấm nút **Dừng** trên thanh thông báo trên thiết bị Android vật lý trong lượt này (kiểm chứng qua bridge JS + FGS APK `v0.3.0` + Chromium & Pixel 7 mô phỏng).

## Cập nhật 26/11/2026 — Sửa đóng băng WebView/Renderer ở nền Android (`APK v0.4.0`) & phục hồi sau tạm dừng (Pages `79c3b2ea`)

- **Chẩn đoán từ trace thực tế (`AiAttemptHistory` trên `v0.3.0 + OTA v0.3.5`):**
  - Dù đã có `BackgroundWorkService` (`dataSync` FGS + `PARTIAL_WAKE_LOCK`), log `21:25:51 → 21:35:02` cho thấy khoảng trễ `75 giây` cho timer `2.5s` (Chromium 1/min background timer throttling) rồi request kéo dài `372,7 giây` và tự hủy bằng `ai_timeout` không có `HTTP 504` (`client_deadline` nổ ngay khi mở màn hình).
  - Nguyên nhân: `CapacitorWebView` vẫn nhận `onWindowVisibilityChanged(View.GONE)` và giữ chính sách ưu tiên renderer mặc định (`waivedWhenNotVisible = true`), khiến Chromium hạ renderer `sandboxed_process` về `WAIVED` và đóng băng Page sau 5 phút tắt màn/ẩn app. Ngoài ra `BackgroundWorkService.RUNNING` chỉ bật bất đồng bộ sau `onStartCommand()`.
- **Sửa lớp Native Android (`versionCode=4`, `versionName=0.4.0`, `bundleId=0.4.0-r4`):**
  - [`KeepAliveWebView.java`](../android/app/src/main/java/vn/thuphong/reader/KeepAliveWebView.java) (`extends CapacitorWebView`) + [`capacitor_bridge_layout_main.xml`](../android/app/src/main/res/layout/capacitor_bridge_layout_main.xml): giữ `RENDERER_PRIORITY_IMPORTANT` (`waivedWhenNotVisible = false`), chặn chuyển `onWindowVisibilityChanged`/`onVisibilityChanged` sang ẩn khi keep-alive bật và hoàn trả đúng trạng thái thực khi tắt tác vụ nền hoặc `MainActivity.onDestroy()`.
  - [`BackgroundWorkService.java`](../android/app/src/main/java/vn/thuphong/reader/BackgroundWorkService.java), [`BackgroundWorkPlugin.java`](../android/app/src/main/java/vn/thuphong/reader/BackgroundWorkPlugin.java), [`MainActivity.java`](../android/app/src/main/java/vn/thuphong/reader/MainActivity.java), [`AndroidManifest.xml`](../android/app/src/main/AndroidManifest.xml): thêm cờ đồng bộ `KEEP_ALIVE_REQUESTED` trước `startForegroundService`, `ACCESS_WIFI_STATE` + `WifiLock` (`WIFI_MODE_FULL_LOW_LATENCY` API 29+), nhịp pulse native `15 giây` gọi `pulseBackgroundKeepAlive()` để chống OEM ROM dừng timers WebView.
- **Phục hồi phía JS khi hệ điều hành vẫn tạm dừng (Web / OEM mạnh tay):**
  - [`ai-translate.ts`](../src/features/ai/services/ai-translate.ts), [`ai-job.ts`](../src/features/ai/services/ai-job.ts), [`ai-auto-resume.ts`](../src/features/ai/services/ai-auto-resume.ts): nhận diện timer quá hạn do OS ngủ (`overshootMs >= 15.000` ms) thành `reason='background_suspended'` (`friendlyAiError` tách riêng thông báo), cộng bù ngân sách thời gian chương tối đa `30 phút` (vẫn giữ trần `sends`), và lên lịch tự thử lại sau `1 giây`.
  - [`ai-metrics.ts`](../src/features/ai/services/ai-metrics.ts), [`AiAttemptHistory.tsx`](../src/features/ai/components/AiAttemptHistory.tsx): đánh dấu `(có tạm dừng ở nền)` khi lượt bị OS treo.
  - [`Reader.tsx`](../src/features/reader/components/Reader.tsx): lắng nghe thêm sự kiện `pause` của Capacitor để flush tiến độ đọc & chế độ AI ngay khi app xuống nền dù `KeepAliveWebView` vẫn giữ `View.VISIBLE`.
- **Bằng chứng kiểm chứng:**
  - Unit (`12/12` file, `135/135` ca đạt gồm `tests/ai-suspension-recovery.test.ts` `4/4`; `ai-activity-stream.test.ts` `15/20` và `ai-speed.test.ts` `14/15` chỉ còn các ca lỗi nền có sẵn trên `HEAD` trong `unit-full.log`).
  - Build Web `VITE_TTS_GATEWAY=capcut-v2` (`index-ClXO2rK8.js`) + E2E (`background-ai-continue.spec.ts` + `ai-persistent-cache.spec.ts` `20/20`) + APK release `Thu-Phong-0.4.0-release.apk` (`38.961.698` byte, đã ký & verify RSA, 7 từ điển đóng gói, layout gộp `KeepAliveWebView`) + Pages `79c3b2ea` + smoke production cô lập đạt.
- **Giới hạn:** Chưa test thực địa trên điện thoại Android vật lý tắt màn hình trong nhiều phút với APK `v0.4.0` mới (cần người dùng cập nhật APK `v0.4.0` trong app để kiểm chứng trên máy thật).



