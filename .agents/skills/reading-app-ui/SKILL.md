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

1. **Responsive App Shell (`data-surface` + `@container`)**
   - **App Surface (`data-surface="app"`: Android APK, `<= 899px`, or `(pointer: coarse) and (max-width: 1024px)`):** Compact top context header + fixed Bottom Navigation Bar (`62px + env(safe-area-inset-bottom)`) for the 3 primary destinations (`Tủ sách`, `Dịch tạm`, `Cài đặt`), automatically hidden on `StoryDetail`, `Reader`, and when IME is open (`html[data-ime-open="true"]`).
   - **Web Surface (`data-surface="web"`):** Left vertical Navigation Rail (`204px`, collapsible to `64px` icon-only) with max content width `1200px`, preserving keyboard focus and native link semantics (`NavigationLink`).

2. **Bookshelf & Album Hierarchy (Bắt buộc giữ nguyên phân cấp)**
   - Preserve **Tác giả (Album) → Series (Album con) → Truyện → Chương** — NEVER flatten sub-albums into sibling cards.
   - Feature a high-priority **"Đọc tiếp" (`RecentReadsShelf`)** — pinned left column on Web (`@container (min-width: 48rem)`), collapsed 1-line header by default on App — showing book cover, converted title, current chapter, and progress bar without mixing `/phong-toi`.
   - Keep book cards distinct across Grid / List / Compact at every width: on narrow containers (`@container (max-width: 619px)`), Grid MUST remain 2–3 portrait cover columns (`aspect-ratio: 3/4`) distinct from 1-column horizontal List.

3. **Story Detail (`StoryDetail`)**
   - Web: 2-column layout (`minmax(300px, 336px) 1fr` sticky aside + 2-column TOC, collapsing at `<= 1160px` / `<= 980px`).
   - App: 1-column vertical layout with fixed bottom **"Đọc tiếp" / "Đọc từ đầu"** action bar (hidden on `data-ime-open="true"`), TOC search, ascending/descending sort, and AI offline preload panel.

4. **Immersive Reader (`Reader`)**
   - **One-Bar Rule (Single Unified Bar):** Both Web (`.web-reader-topbar`, `44px`, no redundant `a.web-back-link`) and App (`.app-top-bar`, `52px`, NO second `.app-bottom-bar`) use **one single bar** configurable at Top or Bottom (`webBarPosition`), plus an optional bottom-right one-hand floating 3-button stack (`⚙ AI` `62×40`, `🎧` `52×52`, gear SVG `48×48`, `webQuickToolsPosition = 'right'`) that dims/retracts while scrolling. Preserve the `.reader-layout > .reader-canvas` anti-unmount contract.
   - **Legacy STV cleanup:** Replace harsh `#337ab7`, `3px` boxy borders, `Arial` defaults, and cramped floating boxes with cohesive tokenized surfaces (`tokens.css`), `var(--ui-accent)` / rounded sheets, and `SettingsTriggerSvg` (gear icon instead of `Aa`).
   - **Bottom Sheets (App) vs Docked Panes (Web):** On App, TOC, Display Settings, TTS Player, AI Controls, and Word/Name Lookup open as rounded Bottom Sheets (`border-radius: 20px 20px 0 0`, `nonModal` for Display & TTS so prose remains visible, core face `overflowY = 0`, `padding-bottom: env(safe-area-inset-bottom)`). On Web, tools open as pinnable/resizable (`280–720px`) left/right Docked Panes with a unified 5-tab right dock.
   - **Reading Canvas & Typography:** Dedicated reader themes (Trắng, Giấy ngà/Sepia, Xanh dịu/Sage, Tối dịu, Đen OLED — zero harsh `#ffff00` TTS highlight via `color-mix`), comfortable measure, `line-height: 1.65–1.9`, Vietnamese-ready OFL fonts (`Be Vietnam Pro`, `Literata`, `Lora`) + standard system stacks (never bundle copyrighted `Bookerly.ttf`).

5. **Non-Negotiable Feature Preservation**
   - Keep all **Chế độ đọc (`Gốc / Convert / AI`)** + tap-to-edit **Name** (`WordPopup`) + Name packs sync.
   - Keep **Prewarm AI indicator**, streaming AI progress, **100-chapter Offline Preload** (`OfflinePreloadPanel`), **Background Activity banner** (`BackgroundActivityBanner`), **TikTok TTS player**, and **Android Pull-to-Refresh**.

## Quality & Verification Checklist

- Every theme change MUST be checked across all 3 app themes (**Trắng**, **Giấy**, **Tối**) and all states (**hover**, **active/selected**, **aria-pressed**, **focus-visible**, **disabled**).
- **Surface-specific typography & control density (`tokens.css`):**
  - **`data-surface="app"` (Mobile / Android APK):** Keep touch-friendly targets (`>= 44–48px` buttons/rows, `50px` TOC rows, `18px` card titles, `16px` inputs to prevent WebView zoom).
  - **`data-surface="web"` (Desktop Web):** Use compact pointer-first density and compensate for `Be Vietnam Pro` / `Lora` large x-height — `13.5px` body, `15px` card titles, `16.5px` section H2, `22px` page/detail H1, `34px` standard buttons/inputs (`30px` compact pills/tabs, `38px` primary CTAs & TOC rows, `44px` Reader topbar with `34×34px` quick tools). Keep `:root` font-size fixed (`15px`) so `rem`/`@container` metrics stay stable, and keep `.prose` font-size decoupled under user control.
- Respect `prefers-reduced-motion: reduce`, `overscroll-behavior: contain` inside sheets/drawers (especially so `AndroidPullToRefresh` never misfires), and `env(safe-area-inset-*)` on Android/PWA cutouts.
- Consult [Web vs App UX Guide](../../../private-novel/docs/WEB-VS-APP-UX-GUIDE.md) (empirical user preferences, single-bar Reader rule, zero-obstruction canvas, component pattern matrix, and 12-point future upgrade checklist) and [Mobile Reading App UI References](./references/mobile-reading-apps.md) before designing or refactoring screens.
