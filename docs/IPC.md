# Host ↔ Media Engine IPC

Two hops:

1. **Frontend → Rust host**: Tauri `invoke("engine_command", { cmd })` and the `engine-event` Tauri event.
2. **Rust host (`apps/engine`) → mpv**: mpv JSON IPC over one persistent connection.

Shared TypeScript types live in `packages/ipc-protocol`; `apps/engine/src/lib.rs` mirrors them with serde (`op` / `type` tags, camelCase fields).

## Transport (host → mpv)

| Platform | Path |
|----------|------|
| Windows | Named pipe `\\.\pipe\pcue-mpv-{hostPid}-{generation}` |
| macOS / Linux | Unix socket in the temp dir, same naming |

The host spawns mpv with `--config=no` (user `mpv.conf` is ignored), `--idle=yes`, `--keep-open=yes --keep-open-pause=yes` (Hold freezes the last frame), no OSC/OSD/input bindings, and `--volume-max=100`. On Windows mpv is attached to a Job Object with KILL_ON_JOB_CLOSE so it never outlives the app.

## Commands (frontend → host)

```ts
type EngineCommand =
  | { op: "load"; path: string; startMs: number; endMs: number | null; video: boolean; loop: boolean }
  | { op: "play" }
  | { op: "pause" }
  | { op: "stop" }
  | { op: "seek"; positionMs: number }        // absolute+exact
  | { op: "setEnd"; endMs: number | null }    // out-point armed while playing
  | { op: "setLoop"; looped: boolean }        // loop switched off mid-play
  | { op: "setGain"; gain: number }           // 0..100 → mpv `volume`
  | { op: "setOutput"; bounds: Rect | null }  // physical px of the target monitor; null = no window
  | { op: "setVideo"; visible: boolean };
```

| op | Notes |
|----|--------|
| `load` | Sets `start`, `end`, `loop-file` and video track before `loadfile replace`, then unpauses. Video is shown only when `video && output != null`. |
| `setGain` | The **only** volume path. Fades are computed in the frontend (cue tick, 25 ms) and coalesced by the gain sender (≤ 1 send / 25 ms, always ends on the latest value). |
| `setOutput` | Windows: bounds → monitor index (EnumDisplayMonitors order, same as mpv), then `screen`/`fs-screen` + `force-window` + `fullscreen`. mpv ignores `fs-screen-name` on Windows and reads `geometry` offsets relative to the current screen, so neither is used. The window is always-on-top, hidden from the taskbar, and never takes focus (`--ontop --show-in-taskbar=no --focus-on=never`), like the legacy OutputWindow. |

## Events (host → frontend)

```ts
type EngineEvent =
  | { type: "ready"; pid: number; restarted: boolean }
  | { type: "time"; positionMs: number }      // ~30 Hz, jumps > 300 ms always sent
  | { type: "duration"; durationMs: number }
  | { type: "paused"; paused: boolean }
  | { type: "eof" }
  | { type: "loadFailed"; message: string }
  | { type: "crash"; message: string };
```

`eof` drives the end action (next / stop / hold / loop) in the frontend controller — the engine never decides the next cue.

## Watchdog

1. The host pings mpv (`get_property pid`) every 2 s.
2. No reply for 7 s, or the process exits → mpv is killed, `crash` is emitted, and the host respawns it (up to 5 attempts), re-applying gain and output.
3. `ready { restarted: true }` → the UI selects the cue that was playing so the operator can resume with one key.

## Display API

```ts
type DisplayInfo = { id: string; label: string; isPrimary: boolean; bounds: Rect };
listDisplays(): Promise<DisplayInfo[]>   // Tauri monitor enumeration, physical px
```

macOS (on hold): would use the same interface; bounds come from the same Tauri monitor API.
