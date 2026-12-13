# PCue desktop (Tauri 2 + React)

```powershell
npm install
./scripts/fetch-mpv.ps1   # once: downloads mpv into src-tauri/sidecars
npm run tauri dev
```

mpv lookup order: `PCUE_MPV`, bundled `sidecars/mpv.exe`, `src-tauri/sidecars` (debug builds), then `PATH`. If none is found the app shows the error in the status chip; there is no mock engine.

## Releases and auto-update

Push a `v1.2.3` tag (`desktop-v1.2.3` makes a prerelease that the updater feed ignores). `.github/workflows/desktop-release.yml` sets the app version from the tag, builds, signs the updater bundle, publishes a GitHub Release, and copies its `latest.json` to the fixed `updater` release, which the app checks on startup (`plugins.updater.endpoints` in `tauri.conf.json`). Dev builds skip the check.

Required repository secrets (Settings → Secrets and variables → Actions):

- `TAURI_SIGNING_PRIVATE_KEY`: full contents of the private key file (`%USERPROFILE%\.tauri\pcue-updater.key`). Its public half is `plugins.updater.pubkey`.
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: only if the key has a password. The current key has none, so skip this secret.

Losing the private key means installed apps can no longer verify updates; keep a backup outside this machine.

Shared logic: `packages/cue-core`, IPC types: `packages/ipc-protocol`, engine crate: `apps/engine`.
UI is a port of `legacy/wpf/PCue/MainWindow.xaml` + `Themes/AppTheme.xaml`; `src/controller.ts` ports `MainViewModel`.
