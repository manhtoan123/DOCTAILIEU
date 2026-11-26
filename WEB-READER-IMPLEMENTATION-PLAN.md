# Private Novel Reader — chỉ mục làm việc

Tra cứu: [tài liệu theo tính năng](private-novel/docs/README.md), [bản đồ mã nguồn](private-novel/src/README.md), [scripts](private-novel/scripts/README.md). Điểm bắt đầu của workspace: [README](README.md).
Theo quyết định11/10/2026: app đã chạy, sửa nhỏ theo yêu cầu; đây là chỉ mục, không là checklist bắt buộc mỗi phiên.
Trạng thái/phiên mới nhất ở HANDOFF.md; kiểm thử theo rủi ro ở AGENTS.md.
Kế hoạch đầy đủ/lịch sử giữ nguyên: private-novel/docs/archive/WEB-READER-IMPLEMENTATION-PLAN-2026-10-11-before-light.md.

| Phạm vi | Code chính dưới private-novel/ | Test/tài liệu khi cần |
|---|---|---|
| Import/splitter | src/features/import-export/services/{splitter,importer}.ts, src/workers/import.worker.ts; src/features/import-export/components/{*ImportDialog,ChapterSplitPreview,DocumentPreview}.tsx | tests/chapter-split.test.ts, chapter-storage-roundtrip.test.ts; e2e/chapter-split-preview.spec.ts, import-publication.spec.ts |
| Batch/folder | src/features/import-export/services/{batch-import,folder-selection,folder-import}.ts | tests/batch-import*.test.ts, folder*.test.ts; e2e/one-step-import.spec.ts |
| Reader/Name/Convert | src/features/reader/components/Reader.tsx, src/features/names-convert/components/NameBatchEditor.tsx; src/features/names-convert/services/{language,convert-*}.ts, src/workers/language.worker.ts | e2e/reader-*.spec.ts, name-manager.spec.ts; docs/UI-READER-UX-PLAN.md |
| Album/shelf | src/App.tsx, src/features/library/components/AlbumShelf.tsx; src/features/library/services/{albums,album-registry}.ts | tests/album*.test.ts; e2e/album-*.spec.ts |
| AI | src/features/ai/services/ai-*.ts, src/features/ai/components/AiPanel.tsx; server/ai-*.ts | tests/ai-*.test.ts; docs/AI-KEY-POOL-PLAN.md, AI-TTS-RECOVERY-PLAN.md |
| TTS | src/features/tts/services/tts*.ts, src/features/reader/components/Reader.tsx | tests/tts*.test.ts; e2e/tts-resume.spec.ts; docs/TIKTOK-TTS-GATEWAY.md |
| Storage/cloud/backup | src/core/db.ts, src/features/import-export/services/backup.ts, src/features/sync-cloud/services/cloud-*.ts; server/cloud-*.ts, migrations/ | tests/backup.test.ts, cloud*.test.ts; docs/STORAGE2-IMPLEMENTATION-CHECKPOINT.md |
| Deploy | wrangler.jsonc, wrangler.ai.jsonc, scripts/smoke-*.mjs | skill Wrangler chỉ khi cần deploy; không đổi secrets/migration theo suy đoán |

## Quy tắc chọn việc
- Người dùng chỉ sửa UI/copy/CSS: làm đúng file/luồng, không mở architecture/M0/backlog.
- Sửa logic: chọn invariant và targeted tests; giữ regression mới nếu lỗi có thể tái diễn.
- Rủi ro dữ liệu/auth/cloud/schema: đối chiếu quyết định liên quan, review độc lập + integration; không tin báo cáo cũ thay test.
- Feature lớn/corpus/bulk/storage: lúc đó mới đọc plan M0, số đo và bảng lệch; code thực là nguồn xác minh, không migrate chỉ để khớp tài liệu.
- Open backlog: xem HANDOFF; không tự ưu tiên feature mới khi chưa được yêu cầu.
