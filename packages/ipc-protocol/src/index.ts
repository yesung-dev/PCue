/** Host ↔ media engine messages (mirrors apps/engine). See docs/IPC.md. */

export type Rect = { x: number; y: number; width: number; height: number };

export type EngineCommand =
  | { op: "load"; path: string; startMs: number; endMs: number | null; video: boolean; loop: boolean }
  | { op: "play" }
  | { op: "pause" }
  | { op: "stop" }
  | { op: "seek"; positionMs: number }
  | { op: "setEnd"; endMs: number | null }
  | { op: "setLoop"; looped: boolean }
  | { op: "setGain"; gain: number }
  | { op: "setOutput"; bounds: Rect | null }
  | { op: "setVideo"; visible: boolean };

export type EngineEvent =
  | { type: "ready"; pid: number; restarted: boolean }
  | { type: "time"; positionMs: number }
  | { type: "duration"; durationMs: number }
  | { type: "paused"; paused: boolean }
  | { type: "eof" }
  | { type: "loadFailed"; message: string }
  | { type: "crash"; message: string };

export type DisplayInfo = {
  id: string;
  label: string;
  isPrimary: boolean;
  /** Physical pixels. */
  bounds: Rect;
};
