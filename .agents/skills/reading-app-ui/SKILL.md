---
name: reading-app-ui
description: >-
  Use when designing, reviewing, or refactoring mobile-first novel and e-book reader UI in private-novel/ (Thư Phòng), covering Android Capacitor APK, Mobile Web PWA, and Desktop Web. Enforces reading app patterns (tap-to-toggle bars, bottom sheets, bookshelf progress, Album hierarchy, Trắng/Giấy/Tối themes) while protecting local-first and domain invariants.
---

# Reading App UI — Thư Phòng Guidelines

Use this domain skill together with `impeccable`, `capacitor-best-practices`, `capacitor-accessibility`, and `react-best-practices` whenever designing or implementing UI screens in `private-novel/`.

## Scope & Platform Stance

- **Targets:** Chrome/Edge Windows (Desktop Web) + Chrome Android PWA + Android Capacitor APK (`vn.thuphong.reader`).
- **Surface modes:**
  - *Read mode (Reader screen):* Maximum calm, generous reading canvas, restrained chrome that gets out of the way while reading, predictable one-tap toggle.
  - *Operate mode (Library / Album / Story Detail / Settings):* Clear visual hierarchy, fast resume-reading path, scannable lists, obvious touch/focus feedback.
- **No external UI kits / bloat:** Use clean CSS tokens (`ui-theme.css`) + semantic React components. Do not install Ionic, MUI, Tailwind, or Flutter-clone packages without explicit user approval.
- **Keep Thư Phòng clean:** Never add ads, VIP paywalls, comment feeds, login walls, or discovery home clutter from commercial webnovel apps.

## Core Layout Patterns (Mobile App First + Responsive Desktop)

1. **Responsive App Shell**
   - **Mobile (`<= 768px`) / Android APK:** Compact top context header + fixed Bottom Navigation Bar (`env(safe-area-inset-bottom)`) or concise 3–4 primary destinations (`Tủ sách`, `Dịch tạm`, `Cài đặt`), keeping thumb reach effortless. Avoid multi-row scrolling top tabs on phones.
   - **Desktop (`> 768px`):** Clean top navigation bar or navigation rail within comfortable max container width (`1140px`), preserving keyboard focus and native link semantics (`NavigationLink`).

2. **Bookshelf & Album Hierarchy (Bắt buộc giữ nguyên phân cấp)**
   - Preserve **Tác giả (Album) → Series (Album con) → Truyện → Chương** — NEVER flatten sub-albums into sibling cards.
   - Feature a high-priority **"Đọc tiếp" (`RecentReadCard`)** strip/banner when reading progress exists, showing book cover, converted title, current chapter, and subtle progress percentage/bar.
   - Keep book cards crisp in Grid / List / Compact views with cover ratio consistency, max 2-line title clamp + original Hanzi subtitle, unread/chapter count, and one-tap resume or `⋯` action sheet.

3. **Story Detail (`StoryDetail`)**
   - Header: clean cover thumbnail, primary title + original title, author/album breadcrumb, reading stats badge, and compact collapsible description/facts.
   - Primary CTA: On mobile/Android, provide an immediately reachable **"Đọc tiếp" / "Đọc từ đầu"** action (pinned/sticky bottom bar or prominent header CTA) alongside chapter TOC search + ascending/descending chapter sort + offline preload drawer.

4. **Immersive Reader (`Reader`)**
   - **Tap-to-Toggle Chrome:** Tapping center reading area smoothly toggles top header (`← Quay lại`, title, chapter title) and compact bottom bar (`‹ Trước`, `Mục lục`, `Nghe Audio`, `Cài đặt Aa`, `AI`, `Sau ›`). Bars overlay without reflowing text height (preserve scroll offset!).
   - **Legacy STV cleanup:** Replace harsh `#337ab7`, `3px` boxy borders, `Arial` defaults, and cramped floating desktop boxes with cohesive tokenized surfaces, `var(--ui-accent)` / rounded sheets, and `ReaderFloatingTools` streamlined into the Reader chrome / compact FAB when collapsed.
   - **Bottom Sheets on Mobile (`<= 768px`):** Chapter TOC, Display Settings (`Aa`), TTS Player (`TtsBottomSheet`), AI Controls, and Word/Name Lookup open as rounded Bottom Sheets (`border-radius: 20px 20px 0 0`, drag/close handle, backdrop tap-to-close, `max-height: 75dvh`, `padding-bottom: env(safe-area-inset-bottom)`), switching gracefully to crisp floating popovers/drawers on Desktop.
   - **Reading Canvas & Typography:** Dedicated reader themes (Trắng, Giấy ngà/Sepia, Xanh dịu/Sage, Tối, Đen OLED), live sample/immediate canvas updates, comfortable measure (`max-width: 38em–44em`), `line-height: 1.65–1.9`, Vietnamese-ready serif/sans stacks + `Bookerly` / `Literata` / `Palatino` / `Inter` options.

5. **Non-Negotiable Feature Preservation**
   - Keep all **Chế độ đọc (`Gốc / Convert / AI`)** + tap-to-edit **Name** (`WordPopup`) + Name packs sync.
   - Keep **Prewarm AI indicator**, streaming AI progress, **100-chapter Offline Preload** (`OfflinePreloadPanel`), **Background Activity banner** (`BackgroundActivityBanner`), **TikTok TTS player**, and **Android Pull-to-Refresh**.

## Quality & Verification Checklist

- Every theme change MUST be checked across all 3 app themes (**Trắng**, **Giấy**, **Tối**) and all states (**hover**, **active/selected**, **aria-pressed**, **focus-visible**, **disabled**).
- Minimum interactive target size on mobile: **48×48 px** (`min-height: 44px` absolute floor on dense desktop controls, `48px` preferred on Android bottom bar/FAB/sheet items).
- Respect `prefers-reduced-motion: reduce`, `overscroll-behavior: contain` inside sheets/drawers (especially so `AndroidPullToRefresh` never misfires), and `env(safe-area-inset-*)` on Android/PWA cutouts.
- Consult [Mobile Reading App UI References](./references/mobile-reading-apps.md) before designing or refactoring screens.
