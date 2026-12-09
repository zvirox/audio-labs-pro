# First-Run Smoke Checklist — Audio Labs Pro

Run through this list **before cutting any release tag**. It covers the
promises a fresh install makes: empty start, import → play → clear →
export without a terminal, model download/remove in-app, real recording,
and voice audition/management. Automated gates (`cargo test`, clippy,
`scripts/check-*.sh`, `check:linear`) run in CI on every push; this
checklist is the manual/runtime half.

Record the run in the table at the bottom. Anything marked **must**
failing blocks the tag.

## Preconditions

- Release build of the exact commit being tagged (`cargo build --release`).
- A clean profile: launch with a throwaway data home so no stale project,
  voices, or models leak in:
  `ALP_DATA_HOME=$(mktemp -d) ./target/release/audio-labs-pro`
- Network available (section 4 only). A microphone is needed for section 3;
  without one, note "no input device" instead of failing the release.

## 1. First launch (must)

- [x] App opens on the Dashboard; no demo project, audio, or sample text
      anywhere (empty start-up is a hard rule).
- [x] Sidebar shows all studios; expanding **Voice Studio** reveals
      Cloning/Speech/Models/Lexicon/Takes; the horizontal subtab bar shows
      the same pages. Both navigations stay in sync.
- [x] **Multitrack DAW** timeline is empty: `Tracks 0 · Clips 0`.
- [x] **System Health** numbers are live (refreshing every second);
      unavailable sensors read `—`, never invented values.
- [x] Theme toggle (title bar) switches dark/light; layout holds at the
      minimum window size (1024×640).

## 2. Import → play → clear → export (must)

- [x] Multitrack toolbar **Import**: pick any WAV/FLAC. A `Take 1` track
      appears (created automatically on an empty project) with the clip
      and a real waveform.
- [x] **Play** (toolbar or docked player): playhead advances, meters move,
      pause stops at position. Playback stops cleanly at the end.
- [x] Select the clip and **Delete**: timeline returns to zero clips
      (this is the "clear" step; docked preview also has a × clear).
- [x] Re-import, then **Export** to WAV (and once to FLAC): file is
      written where chosen and decodes (`alp-cli decode <file>` or any
      player). No terminal was needed for any of the above.

## 3. Record a take (must, if an input device exists)

- [x] **Batch & Repair → Captures**: input-device list shows real devices;
      **Record** starts the timer and the input meter responds to sound.
- [x] **Stop** after ~3 s: notice confirms the take, the take appears in
      the Takes list with a real duration, **and** it is added to the
      timeline automatically.
- [x] Play the timeline clip back; then play the take from the list (▶) —
      the docked player shows the source chip; × clears the preview.
- [x] Crash-safety spot check (optional): start a recording, force-kill
      the app (`pkill -9`), relaunch — the interrupted take is recovered
      into the Takes list.

## 4. Models: download → verify → remove (must)

- [x] **Voice Studio → Models**: built-in card shows no actions; Kokoro
      82M reads `NOT_INSTALLED` with size + license shown.
- [x] **Accept license**, then **Download**: progress bar advances;
      **Cancel** mid-download stops with the partial file kept; resuming
      completes and SHA-256 verifies (card flips to installed/verified).
- [x] Turn **Offline** on: Download is disabled with the reason shown.
      Turn it off again.
- [x] **Verify Hash** passes. **Remove** asks for confirmation showing
      the size; confirming frees the model (card back to `NOT_INSTALLED`,
      storage card free space increases). Built-ins can never be removed.
- [ ] **Open folder** opens the real storage directory.

## 5. Voices: audition + library management (must)

- [x] **Cloning** library shows the **Built-in** and **Your voices**
      sections. ▶ on any voice renders and plays through the docked
      player (source chip + × clear); failures show as notices, never
      silent fake playback.
- [x] **Duplicate** a built-in (e.g. Atlas): the copy lands in
      *Your voices*. **Rename** it inline; built-ins show no
      rename/delete actions.
- [ ] **Export** the copy to a `.alpvoice` file (save dialog), then
      **Import** it back (button or drop the file on the window): a
      second copy appears — the original is never overwritten.
- [ ] **Delete** one copy (trash → two-step confirm): it disappears from
      the list and from `~/.local/share/alp/voices/`.

## 6. Project lifecycle (must)

- [ ] Breadcrumb **New / Open / Save**: save the project with the clip
      from §2, close the app, reopen — the timeline (track, clip,
      position) is restored.
- [ ] **Save As** to a new folder works and the breadcrumb follows.

## Results log

| Date | Build (commit) | Tester | Sections | Notes |
| --- | --- | --- | --- | --- |
| 2026-12-09 | `16d0757` + `7fd888e` (beta.11) | agent-driven runtime run | 1, 2, 3 full; 4 mostly; 5 partial; 6 partial | Clean profile (`ALP_DATA_HOME` tmp). §4 found+fixed: Cancel unreachable during download (state-machine order, `7fd888e`). Not completed via synthetic clicks (window stacking / icon targeting under XWayland): §4 Open-folder, Qwen remove, §5 import file-pick + drag-drop + delete-click, §6 bound-session Save write — all bridge paths unit-tested; duplicate/rename/export/audition and Moonshine remove WERE click-verified. tauri-driver automation not available in this environment (no WebKitWebDriver); remains future work. |
| 2026-12-09 | P2–P4 development builds | agent runtime checks | 2 (import/play/export), 3 (record/recover), 4 (catalogue states), 5 (duplicate/rename/export) | Per-phase runtime verification during FUNCTION_FIX P1–P4; full checklist re-run still required before the next tag |

## Automation note

Sections 1–6 are manual today. The intended automation path is
`tauri-driver` (WebDriver) driving the same steps in CI; until that
lands, a human (or agent with desktop control) runs this list per
release and fills the table above.
