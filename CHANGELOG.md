# Freequency v0.2.0-exp.25

- Scale the compact launcher to the active display's usable area without maximizing.
- Saving your launch preference no longer adds a scrollbar or moves the layout.

# Freequency v0.2.0-exp.24

- Open the launcher in a compact, frameless window with Desktop and Browser choices on the home screen.
- Keep music tools, updates, and full uninstall under Settings. Full uninstall still requires confirmation and preserves the song library and downloaded installer.

# Freequency v0.2.0-exp.19

- Review required and optional components before downloading. AI Songwriter is opt-in.
- Display detected components, estimated model downloads, and drive space separately.
- Cancel setup without removing music or existing installations.

# Freequency v0.2.0-exp.18

- Reuse the engine path saved by older Freequency installs.
- The setup window now shows available disk space and distinguishes it from download size.

# Freequency v0.2.0-exp.17

- Removed broken Cover and Remix creation without deleting prior audio or history.
- Added a one-click Windows installer, first-run progress and recovery, and a persistent Freequency app shortcut.
- Automatic setup reuses compatible existing tools and provisions missing music, export, and enabled Songwriter components.

# Freequency v0.2.0-exp.11

## UX/UI refinement

- Kept the exp.10 visual direction and refined it instead of redoing the interface.
- Reworked the bottom audio player into a smaller custom compact player with:
  - cover play/pause button,
  - previous / play-pause / next controls,
  - timeline scrubber,
  - compact shuffle / repeat toggles,
  - integrated volume control.
- Kept playback independent from inspection and bulk selection.
- Reworked song-row action buttons so the three-dot button now opens a real contextual action menu.
- Added song contextual actions for play/pause, details, reuse settings, favorite, rename, export, collection add, and delete/restore.
- Reduced inspector clutter by grouping controls into smaller cards:
  - hero card,
  - track actions,
  - export,
  - collections,
  - lyrics,
  - metadata.
- Improved checkbox and toggle styling.
- Reduced visual noise and tightened button / spacing behavior.

## Validation

- `npm test`: 40/40 passed.
- `node --check web/app.js`: passed.
- Chromium browser fixture passed at desktop and mobile sizes.
- Real preview screenshots captured:
  - `UX-exp11-preview.png`
  - `UX-exp11-inspector.png`
  - `UX-exp11-menu.png`

- Added keyboard shortcuts for playback, library search, inspector close, and short seeking.

## exp.11 phase 2 polish

- Removed the left-panel generation audio format control and kept generation on the stable internal WAV path.
- Added hover help tips for advanced / non-obvious settings and tools.
- Replaced native song rename prompts with an inline rename dialog.
- Standardized new collection creation around the existing inline collection dialog.
- Preserved the compact player and inspector behavior from exp.11.
- Revalidated Node tests and Chromium DOM smoke after the UI changes.

## exp.12
Unified collection creation, collapsible sidebar, collection management and rename API; WAV forced in UI draft serialization; anchored song actions; corrected latent-strength help. Playback queue and remaining dialog polish pending. 41 Node tests and existing isolated Chromium smoke passed.

## v0.2.0-exp.13
- Collections chevron, active navigation, collection playback.
- Session-local playback queue, Play next, Add to queue, reorder/remove/clear, previous history.
- Removed redundant inspector actions (available in contextual menu); preset and bulk export dialogs.
- Kept WAV generation and existing data contracts.
- 43 Node tests passed; isolated Chromium fixture passed at 1440x900 and 390x844, including collection controls, queue consumption and removal. Media simulated.

## v0.2.0-exp.14
- Neutral fixed-size inspector playback control and collapsible style description.
- Centralized export and collection actions; cascading export menu for all six formats and original download.
- Compact two-line player with volume adjacent to transport options.
- Browser regression assertions for export menu, viewport bounds and inspector.

## v0.2.0-exp.15 — Centered player
- Symmetric desktop footer; centered transport and timeline (maximum 820 px).
- Neutral SVG transport, shuffle and repeat states; volume popover with mute.
- Compact responsive layout; fixed inherited grid placement that intercepted queue clicks.
- 43 Node tests passed; existing Chromium fixture passed at desktop and mobile with mocked API and playback. Real audio not tested.

## exp.16
- Collection disclosure uses a left-aligned SVG chevron and label; plus remains at right.
- Removed row play buttons; Play collection remains available through the existing management dialog.
- 43 Node tests passed; Chromium fixture passed at desktop/mobile with simulated playback.
