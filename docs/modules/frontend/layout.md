# `frontend/src/layout`

## Shell Geometry

- **Window:** Default `1280x800` (16:10), minimum `1024x640`, frameless solid opaque window (`decorations: false`, `transparent: false`, `shadow: true`).
- **`TitleBar` (40 px):** Owns window drag, double-click maximize, `ThemeToggle`, and window controls (`WindowControls.tsx` retired).
- **`PageShell`:** the single page shell (max-width 1120px, 24px padding, 24px section gaps, 20/28 page title) used by every workspace.
- **`PrimaryRail` / `Sidebar` (240 px expanded, 56 px collapsed):** Workspace switcher across Dashboard, Voice Studio, Multitrack DAW, Audiobook Lab, Video Dubbing, Batch & Repair, DSP & Effects, and Preferences. Each workspace with sub-pages renders as an expandable group (chevron sibling button, indented children behind a guide line, active child marked with a filled row + left bar); expanded state auto-opens the active workspace. `WORKSPACE_SUBTABS` lives in `PrimaryRail` and feeds both the sidebar groups and the horizontal `SubtabTopBar`, which is retained as a second, always-visible path to the same sub-pages.
- **`Breadcrumb` + `SubtabTopBar`:** workspace-name bar (no breadcrumb trail — the sidebar and subtab tabs already show location) with project New/Open/Save buttons (native folder dialogs), the studio action toolbar, and the workspace subtab switcher. Subtab labels are ≤ 2 words.
- **`InspectorDrawer` (280 px right drawer):** Toggleable (`Ctrl+B`) **overlay** — it floats above the page instead of squeezing it, so workspace content never clips. Channel gain/pan strip, Mute/Solo/Arm buttons, segmented output meter, and loudness normalize toggle.
- **`DockedPlayer` (56 px bottom transport):** Global Play/Pause/Stop/Record/Loop transport, timecode scrub slider, discrete segmented stereo peak meters, sample rate badge, and master gain slider.
- **`panelLayout.ts`:** Window-resize bounds clamping and overlap auto-tidying (`tidyPanels`, `clampPanels`, `hasOverlap`).
