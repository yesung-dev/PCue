import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { DisplayInfo, EngineCommand, EngineEvent } from "@pcue/ipc-protocol";

export const startEngine = () => invoke<void>("engine_start");
export const restartEngine = () => invoke<void>("engine_restart");
export const sendCommand = (cmd: EngineCommand) => invoke<void>("engine_command", { cmd });
export const listDisplays = () => invoke<DisplayInfo[]>("list_displays");
export const setKeepAwake = (active: boolean) => invoke<void>("set_keep_awake", { active });
export const fileExists = (path: string) => invoke<boolean>("file_exists", { path });
export const expandMediaPaths = (paths: string[]) => invoke<string[]>("expand_media_paths", { paths });
export const takeOpenedFiles = () => invoke<string[]>("take_opened_files");
export const onOpenedFiles = (handler: () => void): Promise<UnlistenFn> =>
  listen("opened-files", () => handler());
export const loadSession = () => invoke<string | null>("load_session");
export const saveSession = (data: string) => invoke<void>("save_session", { data });
export const readTextFile = (path: string) => invoke<string>("read_text_file", { path });
export const writeTextFile = (path: string, contents: string) =>
  invoke<void>("write_text_file", { path, contents });

export type LibraryEntry = { id: string; name: string; updatedAt: number; itemCount: number };
export const listLibraryPlaylists = () => invoke<LibraryEntry[]>("list_library_playlists");
export const saveLibraryPlaylist = (args: {
  id: string | null;
  name: string;
  data: string;
  itemCount: number;
}) => invoke<LibraryEntry>("save_library_playlist", args);
export const loadLibraryPlaylist = (id: string) => invoke<string>("load_library_playlist", { id });
export const deleteLibraryPlaylist = (id: string) => invoke<void>("delete_library_playlist", { id });

export const onEngineEvent = (handler: (ev: EngineEvent) => void): Promise<UnlistenFn> =>
  listen<EngineEvent>("engine-event", (e) => handler(e.payload));

/** Reads the duration in the webview so the engine is never busy probing. Returns -1 on failure. */
export function probeDuration(path: string, isVideo: boolean): Promise<number> {
  return new Promise((resolve) => {
    const el = document.createElement(isVideo ? "video" : "audio");
    let done = false;
    const finish = (ms: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      el.removeAttribute("src");
      el.load();
      resolve(ms);
    };
    const timer = setTimeout(() => finish(-1), 8000);
    el.preload = "metadata";
    el.muted = true;
    el.onloadedmetadata = () =>
      finish(Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration * 1000) : -1);
    el.onerror = () => finish(-1);
    el.src = convertFileSrc(path);
  });
}

/**
 * Coalesces gain updates: at most one IPC call per `intervalMs`, always ending on the latest value.
 * Volume sliders and fades never flood the engine.
 */
export function createGainSender(intervalMs = 25) {
  let pending: number | null = null;
  let last = -1;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    timer = null;
    if (pending === null || pending === last) return;
    last = pending;
    pending = null;
    void sendCommand({ op: "setGain", gain: last }).catch(() => {
      last = -1;
    });
    timer = setTimeout(flush, intervalMs);
  };

  return {
    set(gain: number) {
      pending = gain;
      if (!timer) flush();
    },
    /** Next set() is sent even if unchanged (e.g. after an engine restart). */
    invalidate() {
      last = -1;
    },
  };
}
