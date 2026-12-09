# `frontend/src/workspaces`

11 Linear-styled workspace components (9 top-level destinations: Studio launcher + 6 studios + System Health + Preferences) built on `LinearCard`, `Card`, `Button`, `Slider`, `Toggle`, `Tabs`, the shared `PageShell`, and Canvas 2D views (chart-free):

1. **`DashboardWorkspace`:** the Studio launcher — six large hero cards (Clone Voice, Speech, Multitrack, Audiobook, Dubbing, Transcribe; floating `--bg-surface-2` panels with original stroke artwork and always-visible arrows) above three compact cards (Effects, Repair, Models), each deep-linking into a workspace subtab; no telemetry, no fabricated data.
2. **`SystemHealthWorkspace`:** live host telemetry plus session/engine/automation detail. Six stat cards (CPU load, RAM used, CPU temp, disk free, GPU, inference daemon) poll `getSystemStats` at 1 Hz; a Canvas 2D chart plots CPU/RAM over 15 min; unavailable sensors render `—`. Status pill is derived from real temp/RAM thresholds — no invented health score. Hosts the `Native` / `rev N` badges formerly shown in the page header.
3. **`VoicesWorkspace` & `CloningConsentModal`:** Zero-shot cloning profile list, mandatory written speaker consent attestation dialog, voice similarity and preview player.
4. **`GenerateWorkspace`:** Text-to-speech synthesis prompt workbench, speech speed/pitch sliders, and rendered take history.
5. **`MultitrackWorkspace`:** Arranger toolbar (`Undo`, `Redo`, `Split`, `Delete`, `Snap`, `Ripple`, global `Wave | Spectral | Split` switcher), zoom controls, full-bleed `MultitrackCanvas`, and track/clip footer bar.
6. **`StoriesWorkspace`:** Long-form audiobook chapter scripting, speaker voice tagging, and synthesis queue status.
7. **`CapturesWorkspace`:** Live microphone capture, VAD word-level transcript, spectral repair, click removal, LUFS analysis, and a `Tempo & Pitch` subtab (WSOLA time stretch + offline pitch shift). All paths come from file pickers — nothing is pre-filled.
8. **`EffectsWorkspace`:** cleanup stages, parametric EQ with a live Canvas 2D magnitude/phase plot, dynamics, a `Time` subtab (Delay, Multi-Tap Echo, Reverb parameters from the effect catalogue), and the discovered CLAP / LV2 / VST3 plugin list.
9. **`ModelsWorkspace`:** model catalogue with SPDX license accept/download (progress + cancel events, resumable), verify, remove with confirmation, persisted offline toggle, and storage-info/open-folder actions; built-ins show no download actions.
10. **`SettingsWorkspace`:** Audio hardware devices (ALSA null/plugin pseudo-endpoints are hidden behind a "Show all devices" toggle), the model catalogue, MCP AI security tiers with client approvals, Window & Surface, delivery loudness presets, and the keyboard shortcut reference.
11. **`DubbingWorkspace`:** Video playback sync, Demucs stem isolation, ADR dialog fitting, and subtitle burn-in / lossless remux controls.
