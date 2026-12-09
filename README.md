# Freequency

Freequency makes ACE-Step easier to use. It is a local music studio with recommended generation settings already selected, so you can create a song without tuning the engine. Advanced Generation gives you per-song control when you want it. AI Songwriter optionally uses Ollama for local lyrics and style suggestions.

Freequency is independent and is not affiliated with Suno. It runs on your computer. No subscription, no credits, and no “pay more to keep what you already had” surprise.

## Install on Windows

Run `Freequency-Setup-<version>-x64.exe`. Choose **Continue in desktop app** or **Continue in browser instead**. Both run on your PC and use the same local setup and music library. Tick **Remember my choice** to skip the chooser on later launches. Setup shows expected model downloads and reuses an existing compatible engine when possible. Use the Windows installer to choose where to put the app. In the launcher, **Setup options** lets you choose where to install the larger engine and model files, reuse a compatible engine folder, or add AI Songwriter. Your library is stored separately and is not moved by choosing another install directory. There is no separate Node.js or Python installer to run. After setup, open **Freequency** from Start or pin the running app to the taskbar, not the setup file. Switch interfaces from the tray, or change the default in **Settings → Interface**.

- **Requirements for automatic music setup:** Windows x64, internet, and available disk space. Keep the recommended path unless you want to move the larger model files. Setup automatically selects CUDA on PCs with a detected NVIDIA driver, ROCm 7.2 on AMD-supported Windows 11 hardware, or Intel XPU on supported Windows 11 Arc graphics. If accelerated setup is unavailable, you can explicitly select slower CPU generation. The launcher installs only the selected runtime, reuses an existing compatible engine if possible, and tests it before fetching the common ACE-Step model bundle. Drivers are not installed automatically. A fresh setup may need 50 GB of free disk space for tools, models and temporary files; that is not the download size.
- **Downloads:** ACE-Step and uv from GitHub, the locked Python environment and music models from upstream package/model sources, with FFmpeg installed on demand for extra export formats. AI Songwriter is off for fresh installs; select it if you want Ollama-based lyric and style suggestions. **Cancel setup** stops the launcher’s work without removing existing apps or songs. Already-completed downloads can be reused on retry.
- **Existing installs:** the launcher checks your configured ACE-Step folder, the engine path saved by the old browser launcher, and common locations. For custom locations, choose **Use an existing ACE-Step folder** in setup or set the engine folder in the studio. Setup does not delete old installations or move generated music. Keep either Freequency’s built-in music API or a compatible external API running, not a second Gradio session for the same engine.
- **If music setup cannot finish:** retry, choose a compatible existing folder, or open the studio without setup to use the library. You can reopen **Set up or repair music tools** from the tray.

These additional runtimes are experimental. Installer and command fixture tests are not physical GPU validation. The pinned ACE-Step runtime uses a common model bundle even for CPU mode. CPU mode skips the planner and uses a simple default style if no style is entered. Windows on Arm is not included.

## Create and organize music

Enter lyrics and a style, or create an instrumental. Review Songwriter suggestions before applying them. Queue original generations, then organize tracks into collections, favorite them, or export them. If conversion fails, the original WAV remains playable. Cover and Remix creation were removed; existing tracks, lyrics, and history are kept.

## Report a problem

In **Settings → Diagnostics**, preview and copy the local diagnostic report. The launcher and tray can show a short report even if the studio does not open. Reports are bounded and contain only app version, platform, approximate UTC time, fixed error categories, and random IDs for individual attempts. They do not include raw errors, paths, song contents, API keys or persistent user identifiers. Freequency never uploads these reports. Share one privately with the maintainer, or paste it into a public GitHub issue if you choose.

## Develop

```sh
npm ci
npm test
npm start
```

Open `http://127.0.0.1:7870` for the development studio, or run `npm run desktop` for Electron. On Windows, `npm run package` builds the x64 installer. See [Architecture](ARCHITECTURE.md) and [Changelog](CHANGELOG.md).
