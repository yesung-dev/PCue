# pcue-engine

mpv sidecar launcher, JSON IPC client, and watchdog used by `apps/desktop`.

## Runtime

The host (`apps/desktop/src-tauri`) resolves mpv: `PCUE_MPV`, bundled `sidecars/mpv.exe`, then `PATH`.

## Smoke test against real mpv

```powershell
cargo run --example smoke -- <path\to\mpv.exe> <media file>
```

Checks in/out points + eof, trimmed and start-only loops, seek, loop-off mid-play, and crash recovery.

## Protocol

See `docs/IPC.md` and `packages/ipc-protocol`.
