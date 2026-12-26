import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  AUDIO_EXTENSIONS,
  createItem,
  fadeInGain,
  fadeOutGain,
  fadeStopGain,
  FADE_STOP_OPTIONS,
  formatClock,
  formatCountdown,
  formatCue,
  isVideo,
  MEDIA_EXTENSIONS,
  parseClock,
  parseDuration,
  parseSeconds,
  resolveEndAction,
  trySetFade,
  trySetInPoint,
  trySetOutPoint,
  VIDEO_EXTENSIONS,
  type CueEndAction,
  type EditResult,
  type PlaylistItem,
} from "@pcue/cue-core";
import type { DisplayInfo, EngineEvent } from "@pcue/ipc-protocol";
import {
  createGainSender,
  expandMediaPaths,
  fileExists,
  listDisplays,
  deleteLibraryPlaylist,
  listLibraryPlaylists,
  loadLibraryPlaylist,
  loadSession,
  onEngineEvent,
  probeDuration,
  readTextFile,
  restartEngine,
  saveLibraryPlaylist,
  saveSession,
  sendCommand,
  setKeepAwake,
  startEngine,
  takeOpenedFiles,
  writeTextFile,
  type LibraryEntry,
} from "./engine";

const OUT_ARM_MARGIN_MS = 150;
const SEEK_JUMP_THRESHOLD_MS = 1500;
const SCHEDULE_MISS_GRACE_MS = 10_000;
const SCHEDULE_IMMINENT_MS = 10_000;
const HOLD_STATUS = "마지막 장면에서 멈춤 · 정지 또는 다음으로 해제";

const DISPLAY_POLL_MS = 1000;
const SAVE_DELAY_MS = 500;
const UNDO_LIMIT = 20;
const END_ACTIONS: CueEndAction[] = ["default", "next", "stop", "hold", "loop"];

type UndoEntry =
  | { kind: "remove"; item: PlaylistItem; index: number }
  | { kind: "reorder"; items: PlaylistItem[]; selectedId: string | null };

/** Cue fields written to a .pcue playlist file. Schedules stay out — absolute times go stale. */
type PlaylistFileItem = Pick<
  PlaylistItem,
  "filePath" | "durationMs" | "inPointMs" | "outPointMs" | "fadeInMs" | "fadeOutMs" | "volume" | "endAction"
>;
type PlaylistFile = { version: 1; items: PlaylistFileItem[]; volume?: number };

/** Window prefs only. Volume starts at 80 until a playlist that saved it is loaded. */
type SavedSession = {
  version: 1;
  settings: {
    displayId: string | null;
    fadeStopMs: number;
    autoAdvance: boolean;
    cuePanelOpen: boolean;
    showRemaining: boolean;
  };
};

const PERSISTED: (keyof State)[] = [
  "selectedDisplayId",
  "fadeStopMs",
  "autoAdvance",
  "cuePanelOpen",
  "showRemaining",
];

const PLAYLIST_FILTER = { name: "PCue 재생 목록", extensions: ["pcue"] };

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** Safe `이름.pcue` for the save dialog. Bare "." / ".." would otherwise become "..pcue". */
function playlistFileName(name: string | null | undefined): string {
  let base = (name ?? "").trim().replace(/\.pcue$/i, "");
  base = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").replace(/[. ]+$/g, "").trim();
  if (!base || /^\.+$/.test(base)) base = "재생목록";
  return `${base}.pcue`;
}

function withPcueExt(path: string): string {
  return /\.pcue$/i.test(path) ? path : `${path}.pcue`;
}

export type EngineState = "starting" | "ready" | "restarting" | "failed";

export type State = {
  items: PlaylistItem[];
  selectedId: string | null;
  /** Last cue handed to the engine; stays after stop so 이전/다음 continue from it. */
  currentId: string | null;
  cueActive: boolean;
  playing: boolean;
  holding: boolean;
  fadingOut: boolean;
  autoAdvance: boolean;
  displays: DisplayInfo[];
  selectedDisplayId: string | null;
  outputEnabled: boolean;
  volume: number;
  muted: boolean;
  positionMs: number;
  durationMs: number;
  showRemaining: boolean;
  cuePanelOpen: boolean;
  fadeStopMs: number;
  status: string;
  cueEditMessage: string | null;
  scheduleDelayMode: boolean;
  scheduleDelayText: string;
  scheduleClockText: string;
  scheduleError: string | null;
  now: number;
  engine: EngineState;
  dropActive: boolean;
  /** App library playlist currently open; null if the list came from a file or is new. */
  libraryId: string | null;
  libraryName: string | null;
  library: LibraryEntry[];
};

class Stopwatch {
  private base = 0;
  private startedAt: number | null = null;
  get ms() {
    return this.base + (this.startedAt !== null ? performance.now() - this.startedAt : 0);
  }
  get running() {
    return this.startedAt !== null;
  }
  start() {
    if (this.startedAt === null) this.startedAt = performance.now();
  }
  stop() {
    if (this.startedAt !== null) {
      this.base += performance.now() - this.startedAt;
      this.startedAt = null;
    }
  }
  reset() {
    this.base = 0;
    this.startedAt = null;
  }
  restart() {
    this.base = 0;
    this.startedAt = performance.now();
  }
}

const pad2 = (n: number) => n.toString().padStart(2, "0");

export class Controller {
  state: State = {
    items: [],
    selectedId: null,
    currentId: null,
    cueActive: false,
    playing: false,
    holding: false,
    fadingOut: false,
    autoAdvance: true,
    displays: [],
    selectedDisplayId: null,
    outputEnabled: false,
    volume: 80,
    muted: false,
    positionMs: 0,
    durationMs: 0,
    showRemaining: false,
    cuePanelOpen: true,
    fadeStopMs: FADE_STOP_OPTIONS[2].ms,
    status: "준비",
    cueEditMessage: null,
    scheduleDelayMode: true,
    scheduleDelayText: "5",
    scheduleClockText: "",
    scheduleError: null,
    now: Date.now(),
    engine: "starting",
    dropActive: false,
    libraryId: null,
    libraryName: null,
    library: [],
  };

  private listeners = new Set<() => void>();
  private gain = createGainSender();
  private nextId = 1;
  private playToken = 0;

  // Cue runtime, reset on every playAt / stop.
  private fadeInWatch = new Stopwatch();
  private fadeStopWatch: Stopwatch | null = null;
  private activeFadeInMs = 0;
  private loopActive = false;
  private cueStartedAt = 0;
  private cueGain = 1;
  private appliedVolume = -1;
  private outArmed = false;
  private armedOutMs = Number.MIN_SAFE_INTEGER;
  private sentEndMs: number | null = null;
  private lastEstimateMs = -1;
  private playStatus: string | null = null;
  private volumeBeforeMute = 80;
  private keepAwake = false;

  private clockPos = 0;
  private clockAt = 0;
  private scrubbing = false;
  private pendingSeek: { target: number; until: number } | null = null;

  private probeQueue: string[] = [];
  private probing = false;
  private lostCueId: string | null = null;
  private timers: number[] = [];
  private unlisten: (() => void) | null = null;

  private restored = false;
  private saveTimer: number | undefined;
  private lastSaved = "";
  private undoStack: UndoEntry[] = [];
  private openedReady = false;
  private ingestChain = Promise.resolve();
  /** Output display that was unplugged while showing; output comes back on when it returns. */
  private lostOutputId: string | null = null;
  private refreshingDisplays = false;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = () => this.state;

  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
    if (this.restored && PERSISTED.some((k) => k in patch)) this.scheduleSave();
  }

  private updateItem(id: string, patch: Partial<PlaylistItem> | ((i: PlaylistItem) => PlaylistItem)) {
    this.set({
      items: this.state.items.map((i) =>
        i.id === id ? (typeof patch === "function" ? patch(i) : { ...i, ...patch }) : i,
      ),
    });
  }

  get current(): PlaylistItem | null {
    return this.state.items.find((i) => i.id === this.state.currentId) ?? null;
  }

  get selected(): PlaylistItem | null {
    return this.state.items.find((i) => i.id === this.state.selectedId) ?? null;
  }

  private indexOf(id: string | null) {
    return id === null ? -1 : this.state.items.findIndex((i) => i.id === id);
  }

  get isSelectedCueActive() {
    return this.state.cueActive && this.state.selectedId !== null && this.state.selectedId === this.state.currentId;
  }

  private number(item: PlaylistItem) {
    return pad2(this.indexOf(item.id) + 1);
  }

  // ---- Lifecycle ------------------------------------------------------

  async init() {
    this.unlisten = await onEngineEvent((ev) => this.onEngineEvent(ev));
    this.timers.push(
      window.setInterval(() => this.onCueTick(), 25),
      window.setInterval(() => this.onScheduleTick(), 250),
    );
    await this.restoreSession();
    await this.refreshLibrary();
    await this.refreshDisplays();
    this.timers.push(window.setInterval(() => void this.refreshDisplays(), DISPLAY_POLL_MS));
    try {
      await startEngine();
      this.set({ engine: "ready" });
      this.applyVolume(true);
    } catch (e) {
      this.set({ engine: "failed", status: String(e) });
    }
    this.openedReady = true;
    await this.ingestOpenedFiles();
  }

  dispose() {
    this.timers.forEach((t) => clearInterval(t));
    this.unlisten?.();
  }

  // ---- Session -------------------------------------------------------

  private async restoreSession() {
    try {
      const raw = await loadSession();
      if (raw) this.applyPrefs(JSON.parse(raw) as Partial<SavedSession>);
    } catch {
      // Missing or unreadable prefs → keep defaults.
    } finally {
      this.restored = true;
    }
  }

  private applyPrefs(data: Partial<SavedSession>) {
    if (data.version !== 1) return;
    const st: Partial<SavedSession["settings"]> = data.settings ?? {};
    const fadeStopMs = num(st.fadeStopMs, this.state.fadeStopMs);
    this.set({
      selectedDisplayId: typeof st.displayId === "string" ? st.displayId : null,
      fadeStopMs: FADE_STOP_OPTIONS.some((o) => o.ms === fadeStopMs) ? fadeStopMs : this.state.fadeStopMs,
      autoAdvance: typeof st.autoAdvance === "boolean" ? st.autoAdvance : this.state.autoAdvance,
      cuePanelOpen: typeof st.cuePanelOpen === "boolean" ? st.cuePanelOpen : this.state.cuePanelOpen,
      showRemaining: typeof st.showRemaining === "boolean" ? st.showRemaining : this.state.showRemaining,
    });
  }

  private prefsSnapshot(): string {
    const s = this.state;
    const session: SavedSession = {
      version: 1,
      settings: {
        displayId: s.selectedDisplayId,
        fadeStopMs: s.fadeStopMs,
        autoAdvance: s.autoAdvance,
        cuePanelOpen: s.cuePanelOpen,
        showRemaining: s.showRemaining,
      },
    };
    return JSON.stringify(session);
  }

  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.flushSave(), SAVE_DELAY_MS);
  }

  /** Writes window prefs now; called before the window closes. */
  async flushSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (!this.restored) return;
    const data = this.prefsSnapshot();
    if (data === this.lastSaved) return;
    try {
      await saveSession(data);
      this.lastSaved = data;
    } catch (e) {
      this.set({ status: String(e) });
    }
  }

  // ---- Playlist files ------------------------------------------------

  private playlistPayload(): PlaylistFile {
    return {
      version: 1,
      volume: this.state.muted ? this.volumeBeforeMute : this.state.volume,
      items: this.state.items.map(
        ({ filePath, durationMs, inPointMs, outPointMs, fadeInMs, fadeOutMs, volume, endAction }) => ({
          filePath,
          durationMs,
          inPointMs,
          outPointMs,
          fadeInMs,
          fadeOutMs,
          volume,
          endAction,
        }),
      ),
    };
  }

  private parsePlaylist(raw: unknown): { items: PlaylistItem[]; volume: number | null } {
    const data = raw as Partial<PlaylistFile>;
    if (data.version !== 1 || !Array.isArray(data.items)) throw new Error("지원하지 않는 재생 목록 파일입니다");
    const items = data.items
      .filter((s) => typeof s?.filePath === "string" && s.filePath)
      .map((s): PlaylistItem => {
        const base = createItem(s.filePath, `cue-${this.nextId++}`);
        const outPointMs = num(s.outPointMs, -1);
        const volume = Math.round(Math.min(Math.max(num(s.volume, 100), 0), 100));
        return {
          ...base,
          durationMs: num(s.durationMs, -1),
          inPointMs: Math.max(0, num(s.inPointMs, 0)),
          outPointMs: outPointMs >= 0 ? outPointMs : null,
          fadeInMs: Math.max(0, num(s.fadeInMs, 0)),
          fadeOutMs: Math.max(0, num(s.fadeOutMs, 0)),
          volume,
          endAction: END_ACTIONS.includes(s.endAction) ? s.endAction : "default",
        };
      });
    const volume =
      typeof data.volume === "number" && Number.isFinite(data.volume)
        ? Math.round(Math.min(Math.max(data.volume, 0), 100))
        : null;
    return { items, volume };
  }

  async refreshLibrary() {
    try {
      this.set({ library: await listLibraryPlaylists() });
    } catch {
      this.set({ library: [] });
    }
  }

  /** Overwrite the library entry currently open. */
  async saveLibrary() {
    const { libraryId, libraryName, items } = this.state;
    if (!libraryId || !libraryName) return;
    if (items.length === 0) {
      this.set({ status: "저장할 큐가 없습니다" });
      return;
    }
    try {
      const entry = await saveLibraryPlaylist({
        id: libraryId,
        name: libraryName,
        data: JSON.stringify(this.playlistPayload(), null, 2),
        itemCount: items.length,
      });
      await this.refreshLibrary();
      this.set({
        libraryId: entry.id,
        libraryName: entry.name,
        status: `저장함: ${entry.name} (${items.length}개)`,
      });
    } catch (e) {
      this.set({ status: String(e) });
    }
  }

  /** Create or replace a named entry in the app library. */
  async saveLibraryAs(name: string) {
    const trimmed = name.trim();
    if (!trimmed || /^\.+$/.test(trimmed)) {
      this.set({ status: "이름을 입력하세요" });
      return false;
    }
    if (this.state.items.length === 0) {
      this.set({ status: "저장할 큐가 없습니다" });
      return false;
    }
    try {
      const entry = await saveLibraryPlaylist({
        id: null,
        name: trimmed,
        data: JSON.stringify(this.playlistPayload(), null, 2),
        itemCount: this.state.items.length,
      });
      await this.refreshLibrary();
      this.set({
        libraryId: entry.id,
        libraryName: entry.name,
        status: `저장함: ${entry.name} (${this.state.items.length}개)`,
      });
      return true;
    } catch (e) {
      this.set({ status: String(e) });
      return false;
    }
  }

  async exportPlaylistFile() {
    if (this.state.items.length === 0) {
      this.set({ status: "저장할 큐가 없습니다" });
      return;
    }
    const picked = await save({
      title: "재생 목록 파일로 내보내기",
      filters: [PLAYLIST_FILTER],
      defaultPath: playlistFileName(this.state.libraryName),
    });
    if (!picked) return;
    const path = withPcueExt(picked);
    try {
      await writeTextFile(path, JSON.stringify(this.playlistPayload(), null, 2));
      const name = path.replace(/^.*[/\\]/, "");
      this.set({ status: `파일로 내보냄: ${name} (${this.state.items.length}개)` });
    } catch (e) {
      this.set({ status: String(e) });
    }
  }

  async loadFromLibrary(id: string) {
    try {
      const entry = this.state.library.find((e) => e.id === id);
      const raw = await loadLibraryPlaylist(id);
      const parsed = this.parsePlaylist(JSON.parse(raw));
      await this.applyLoadedPlaylist(parsed, entry?.name ?? "재생 목록", {
        id,
        name: entry?.name ?? "재생 목록",
      });
    } catch (e) {
      this.set({ status: String(e) });
      void this.refreshLibrary();
    }
  }

  async importPlaylistFile() {
    const picked = await open({
      title: "재생 목록 파일 불러오기",
      multiple: false,
      filters: [PLAYLIST_FILTER, { name: "모든 파일", extensions: ["*"] }],
    });
    if (!picked || Array.isArray(picked)) return;
    try {
      const parsed = this.parsePlaylist(JSON.parse(await readTextFile(picked)));
      const name = picked.replace(/^.*[/\\]/, "").replace(/\.pcue$/i, "");
      await this.applyLoadedPlaylist(parsed, name || "재생 목록", null);
    } catch (e) {
      this.set({ status: String(e) });
    }
  }

  async deleteLibrary(id: string) {
    try {
      await deleteLibraryPlaylist(id);
      const clearing = this.state.libraryId === id;
      await this.refreshLibrary();
      if (clearing) this.set({ libraryId: null, libraryName: null, status: "저장해 둔 재생 목록을 지웠습니다" });
      else this.set({ status: "저장해 둔 재생 목록을 지웠습니다" });
    } catch (e) {
      this.set({ status: String(e) });
    }
  }

  /** Empty the list like a fresh launch: stop playback, drop library link, keep window prefs. */
  clearPlaylist() {
    if (this.state.cueActive) {
      this.endCueRuntime();
      void sendCommand({ op: "stop" }).catch(() => {});
    }
    this.undoStack = [];
    this.probeQueue = [];
    this.set({
      items: [],
      selectedId: null,
      currentId: null,
      positionMs: 0,
      durationMs: 0,
      cueEditMessage: null,
      scheduleError: null,
      libraryId: null,
      libraryName: null,
      status: "재생 목록을 비웠습니다",
    });
    this.applyVolume(true);
  }

  private async applyLoadedPlaylist(
    parsed: { items: PlaylistItem[]; volume: number | null },
    label: string,
    library: { id: string; name: string } | null,
  ) {
    const { items, volume } = parsed;
    if (this.state.cueActive) {
      this.endCueRuntime();
      void sendCommand({ op: "stop" }).catch(() => {});
    }
    this.undoStack = [];
    this.probeQueue = [];
    const exists = await Promise.all(items.map((i) => fileExists(i.filePath).catch(() => true)));
    const missing = exists.filter((ok) => !ok).length;
    let status = `불러옴: ${label} (${items.length}개)`;
    if (missing > 0) status += ` · ${missing}개 파일을 찾을 수 없습니다`;
    if (volume !== null && volume > 0) this.volumeBeforeMute = volume;
    this.set({
      items,
      selectedId: items[0]?.id ?? null,
      currentId: null,
      positionMs: 0,
      durationMs: 0,
      cueEditMessage: null,
      scheduleError: null,
      libraryId: library?.id ?? null,
      libraryName: library?.name ?? null,
      ...(volume !== null
        ? { volume: volume > 0 ? volume : this.volumeBeforeMute, muted: false }
        : {}),
      status,
    });
    this.applyVolume(true);
    this.probeQueue.push(...items.filter((i) => i.durationMs <= 0).map((i) => i.id));
    void this.runProbes();
  }

  // ---- Engine events --------------------------------------------------

  private onEngineEvent(ev: EngineEvent) {
    switch (ev.type) {
      case "time":
        this.onTime(ev.positionMs);
        break;
      case "duration":
        if (!this.state.cueActive || ev.durationMs <= 0) break;
        this.set({ durationMs: ev.durationMs });
        if (this.current && this.current.durationMs <= 0 && ev.durationMs > 0)
          this.updateItem(this.current.id, { durationMs: ev.durationMs });
        break;
      case "paused":
        this.onPaused(ev.paused);
        break;
      case "eof":
        // An eof right after loadfile belongs to the previous file.
        if (this.state.cueActive && !this.state.holding && performance.now() - this.cueStartedAt > 300)
          this.completeCue();
        break;
      case "loadFailed":
        if (this.state.cueActive && this.current)
          this.finishStopped(`재생할 수 없는 파일입니다: ${this.current.displayName}`);
        break;
      case "crash":
        this.onEngineCrash();
        break;
      case "ready":
        if (ev.restarted) this.onEngineRestarted();
        break;
    }
  }

  private onTime(pos: number) {
    this.clockPos = pos;
    this.clockAt = performance.now();
    if (this.scrubbing) return;
    if (this.pendingSeek) {
      if (Math.abs(pos - this.pendingSeek.target) <= 400 || performance.now() > this.pendingSeek.until)
        this.pendingSeek = null;
      else return;
    }
    if (this.state.cueActive && Math.abs(this.state.positionMs - pos) >= 1) this.set({ positionMs: pos });
  }

  private onPaused(paused: boolean) {
    if (!this.state.cueActive) return;
    if (paused) {
      this.fadeInWatch.stop();
      this.fadeStopWatch?.stop();
      this.set({ playing: false, status: this.state.holding ? HOLD_STATUS : "일시정지" });
    } else {
      if (this.activeFadeInMs > 0 && this.fadeInWatch.ms < this.activeFadeInMs) this.fadeInWatch.start();
      this.fadeStopWatch?.start();
      this.clockAt = performance.now();
      this.set({
        playing: true,
        status: this.fadeStopWatch ? "페이드 정지 중" : (this.playStatus ?? "재생 중"),
      });
    }
  }

  private onEngineCrash() {
    if (this.state.engine === "restarting") return;
    this.lostCueId = this.state.cueActive ? this.state.currentId : null;
    this.endCueRuntime();
    this.set({
      engine: "restarting",
      positionMs: 0,
      status: "재생 엔진이 멈췄습니다 · 다시 시작하는 중…",
    });
  }

  private onEngineRestarted() {
    const lost = this.state.items.find((i) => i.id === this.lostCueId);
    this.lostCueId = null;
    this.gain.invalidate();
    this.appliedVolume = -1;
    this.applyVolume();
    this.set({
      engine: "ready",
      selectedId: lost?.id ?? this.state.selectedId,
      status: lost
        ? `재생 엔진을 다시 시작했습니다 · ${this.number(lost)}번 큐를 선택해 두었습니다`
        : "재생 엔진을 다시 시작했습니다",
    });
  }

  async restartEngine() {
    await restartEngine();
  }

  // ---- Playlist ------------------------------------------------------

  async addFiles() {
    const picked = await open({
      title: "미디어 파일 추가",
      multiple: true,
      filters: [
        { name: "미디어 파일", extensions: MEDIA_EXTENSIONS },
        { name: "음원", extensions: AUDIO_EXTENSIONS },
        { name: "영상", extensions: VIDEO_EXTENSIONS },
        { name: "모든 파일", extensions: ["*"] },
      ],
    });
    if (!picked) return;
    await this.addPaths(Array.isArray(picked) ? picked : [picked]);
  }

  async addPaths(paths: string[]) {
    const files = await expandMediaPaths(paths);
    if (files.length === 0) return;
    const added = files.map((p) => createItem(p, `cue-${this.nextId++}`));
    this.set({
      items: [...this.state.items, ...added],
      selectedId: this.state.selectedId ?? added[0].id,
      status: `${added.length}개 파일 추가`,
    });
    this.probeQueue.push(...added.map((i) => i.id));
    void this.runProbes();
  }

  /** Explorer / Open with: append to the current list and leave playback alone. */
  ingestOpenedFiles() {
    this.ingestChain = this.ingestChain.then(() => this.drainOpenedFiles()).catch(() => {});
    return this.ingestChain;
  }

  private async drainOpenedFiles() {
    if (!this.openedReady) return;
    const paths = await takeOpenedFiles();
    if (paths.length === 0) return;
    const before = this.state.items.length;
    await this.addPaths(paths);
    if (this.state.items.length === before) this.set({ status: "추가할 미디어 파일이 없습니다" });
  }

  private async runProbes() {
    if (this.probing) return;
    this.probing = true;
    try {
      while (this.probeQueue.length > 0) {
        const id = this.probeQueue.shift()!;
        const item = this.state.items.find((i) => i.id === id);
        if (!item || item.durationMs > 0) continue;
        const ms = await probeDuration(item.filePath, isVideo(item));
        if (ms > 0) this.updateItem(id, (i) => (i.durationMs > 0 ? i : { ...i, durationMs: ms }));
      }
    } finally {
      this.probing = false;
    }
  }

  select(id: string) {
    this.set({ selectedId: id, cueEditMessage: null, scheduleError: null });
  }

  selectPrevious() {
    const { items, selectedId } = this.state;
    if (items.length === 0) return;
    const idx = this.indexOf(selectedId);
    if (idx < 0) this.select(items[0].id);
    else if (idx > 0) this.select(items[idx - 1].id);
  }

  selectNext() {
    const { items, selectedId } = this.state;
    if (items.length === 0) return;
    const idx = this.indexOf(selectedId);
    if (idx < 0) this.select(items[0].id);
    else if (idx < items.length - 1) this.select(items[idx + 1].id);
  }

  removeSelected() {
    const item = this.selected;
    if (!item) return;
    const index = this.indexOf(item.id);
    const wasCurrent = item.id === this.state.currentId;
    const items = this.state.items.filter((i) => i.id !== item.id);
    if (wasCurrent && this.state.cueActive) {
      this.endCueRuntime();
      void sendCommand({ op: "stop" }).catch(() => {});
      this.set({ positionMs: 0, durationMs: 0 });
      this.applyVolume();
    }
    this.pushUndo({ kind: "remove", item, index });
    this.set({
      items,
      currentId: wasCurrent ? null : this.state.currentId,
      selectedId: items[Math.min(index, items.length - 1)]?.id ?? null,
      cueEditMessage: null,
      status: `${pad2(index + 1)}번 큐 제거 · Ctrl+Z로 되돌리기`,
    });
  }

  private pushUndo(entry: UndoEntry) {
    this.undoStack.push(entry);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
  }

  undo() {
    const last = this.undoStack.pop();
    if (!last) {
      this.set({ status: "되돌릴 작업이 없습니다" });
      return;
    }
    if (last.kind === "remove") {
      const items = [...this.state.items];
      const at = Math.min(last.index, items.length);
      items.splice(at, 0, last.item);
      this.set({ items, selectedId: last.item.id, status: `${pad2(at + 1)}번 큐를 되돌렸습니다` });
      return;
    }
    this.set({
      items: last.items,
      selectedId: last.selectedId,
      status: "목록 순서를 되돌렸습니다",
    });
  }

  move(delta: -1 | 1) {
    const item = this.selected;
    if (!item) return;
    const from = this.indexOf(item.id);
    const to = from + delta;
    if (to < 0 || to >= this.state.items.length) return;
    this.pushUndo({ kind: "reorder", items: this.state.items, selectedId: this.state.selectedId });
    const items = [...this.state.items];
    [items[from], items[to]] = [items[to], items[from]];
    this.set({ items });
  }

  /** Drag reorder: `slot` is the gap index (0 = before the first row, length = after the last). */
  moveTo(id: string, slot: number) {
    const from = this.indexOf(id);
    if (from < 0) return;
    const to = slot > from ? slot - 1 : slot;
    if (to === from) return;
    this.pushUndo({ kind: "reorder", items: this.state.items, selectedId: this.state.selectedId });
    const items = [...this.state.items];
    const [item] = items.splice(from, 1);
    items.splice(to, 0, item);
    this.set({ items, selectedId: id });
  }

  setAutoAdvance(v: boolean) {
    this.set({ autoAdvance: v });
  }

  toggleCuePanel() {
    this.set({ cuePanelOpen: !this.state.cuePanelOpen });
  }

  setDropActive(v: boolean) {
    if (this.state.dropActive !== v) this.set({ dropActive: v });
  }

  // ---- Transport -----------------------------------------------------

  play() {
    const { items, cueActive, holding, playing, selectedId, currentId } = this.state;
    if (items.length === 0) return;
    if (cueActive && !holding && !playing && (selectedId === null || selectedId === currentId)) {
      void sendCommand({ op: "play" }).catch(() => {});
      return;
    }
    const idx = selectedId !== null ? this.indexOf(selectedId) : Math.max(this.indexOf(currentId), 0);
    void this.playAt(idx < 0 ? 0 : idx);
  }

  pause() {
    const { holding, playing, cueActive } = this.state;
    if (holding) {
      this.set({ status: HOLD_STATUS });
      return;
    }
    if (playing) void sendCommand({ op: "pause" }).catch(() => {});
    else if (cueActive) void sendCommand({ op: "play" }).catch(() => {});
  }

  playSelected() {
    const idx = this.indexOf(this.state.selectedId);
    if (idx >= 0) void this.playAt(idx);
  }

  previous() {
    if (this.state.items.length === 0) return;
    const cur = this.indexOf(this.state.currentId);
    void this.playAt(cur <= 0 ? 0 : cur - 1);
  }

  next() {
    if (this.state.items.length === 0) return;
    const cur = this.indexOf(this.state.currentId);
    const idx = cur < 0 ? 0 : cur + 1;
    if (idx < this.state.items.length) void this.playAt(idx);
  }

  stop() {
    this.clearSeekHold();
    this.endCueRuntime();
    void sendCommand({ op: "stop" }).catch(() => {});
    this.set({ positionMs: 0, status: "정지" });
    this.applyVolume();
  }

  /** First press fades out; a second press (or while paused) stops at once. */
  fadeStop() {
    const { cueActive, playing, fadeStopMs } = this.state;
    if (!cueActive || !this.current) return;
    if (this.fadeStopWatch || !playing) {
      this.stop();
      return;
    }
    this.fadeStopWatch = new Stopwatch();
    this.fadeStopWatch.start();
    this.set({
      fadingOut: true,
      status: `페이드 정지 중 (${fadeStopMs / 1000}초) · 한 번 더 누르면 즉시 정지`,
    });
  }

  setFadeStopMs(ms: number) {
    this.set({ fadeStopMs: ms });
  }

  seekBy(deltaMs: number) {
    const { cueActive, durationMs, holding, positionMs } = this.state;
    if (!cueActive || durationMs <= 0 || holding) return;
    this.commitSeek(Math.min(Math.max(positionMs + deltaMs, 0), durationMs));
  }

  beginScrub() {
    if (!this.state.cueActive || this.state.durationMs <= 0) return false;
    this.scrubbing = true;
    return true;
  }

  previewScrub(ms: number) {
    if (!this.scrubbing) return;
    this.set({ positionMs: Math.min(Math.max(ms, 0), this.state.durationMs) });
  }

  endScrub(ms: number) {
    if (!this.scrubbing) return;
    this.scrubbing = false;
    this.commitSeek(Math.min(Math.max(ms, 0), this.state.durationMs));
  }

  cancelScrub() {
    if (!this.scrubbing) return;
    this.scrubbing = false;
    this.set({ positionMs: this.clockPos });
  }

  private commitSeek(ms: number) {
    const target = Math.round(ms);
    this.pendingSeek = { target, until: performance.now() + 800 };
    this.clockPos = target;
    this.clockAt = performance.now();
    this.set({ positionMs: target });
    void sendCommand({ op: "seek", positionMs: target }).catch(() => {});
  }

  private clearSeekHold() {
    this.pendingSeek = null;
    this.scrubbing = false;
  }

  toggleTimeDisplay() {
    this.set({ showRemaining: !this.state.showRemaining });
  }

  // ---- Volume --------------------------------------------------------

  setVolume(v: number) {
    const vol = Math.round(Math.min(Math.max(v, 0), 100));
    if (vol > 0) {
      this.volumeBeforeMute = vol;
      this.set({ volume: vol, muted: false });
    } else {
      this.set({ volume: 0, muted: true });
    }
    this.applyVolume();
  }

  /** Per-cue level relative to the master slider (0–100, default 100). */
  setCueVolume(v: number) {
    const item = this.selected;
    if (!item) return;
    const volume = Math.round(Math.min(Math.max(v, 0), 100));
    this.updateItem(item.id, { volume });
    this.set({ cueEditMessage: null });
    if (this.state.cueActive && this.state.currentId === item.id) this.applyVolume();
  }

  toggleMute() {
    if (this.state.muted) {
      this.set({ muted: false, volume: this.volumeBeforeMute > 0 ? this.volumeBeforeMute : 80 });
    } else {
      if (this.state.volume > 0) this.volumeBeforeMute = this.state.volume;
      this.set({ muted: true, volume: 0 });
    }
    this.applyVolume();
  }

  /** Engine gain = master × this cue's volume × current fade gain. */
  private applyVolume(force = false) {
    const master = this.state.muted ? 0 : Math.min(Math.max(this.state.volume, 0), 100);
    const cue =
      this.state.cueActive && this.current ? Math.min(Math.max(this.current.volume, 0), 100) / 100 : 1;
    const vol = Math.round(master * cue * Math.min(Math.max(this.cueGain, 0), 1));
    if (!force && vol === this.appliedVolume) return;
    this.appliedVolume = vol;
    if (force) this.gain.invalidate();
    this.gain.set(vol);
  }

  // ---- Output --------------------------------------------------------

  /** Also polled about once a second, so plugging or unplugging a monitor shows up on its own. */
  async refreshDisplays() {
    if (this.refreshingDisplays) return;
    this.refreshingDisplays = true;
    try {
      this.applyDisplays(await listDisplays());
    } catch (e) {
      this.set({ status: String(e) });
    } finally {
      this.refreshingDisplays = false;
    }
  }

  private applyDisplays(displays: DisplayInfo[]) {
    const { displays: old, selectedDisplayId: prevId, outputEnabled } = this.state;

    const back = this.lostOutputId ? displays.find((d) => d.id === this.lostOutputId) : undefined;
    if (back) {
      this.lostOutputId = null;
      this.set({ displays, selectedDisplayId: back.id });
      void this.applyOutputEnabled(true, `출력 모니터가 다시 연결되어 영상 출력을 켰습니다 · ${back.label}`, false);
      return;
    }

    const still = displays.find((d) => d.id === prevId);
    if (still) {
      if (JSON.stringify(old) === JSON.stringify(displays)) return;
      const before = old.find((d) => d.id === prevId);
      this.set({ displays });
      if (outputEnabled && before && JSON.stringify(before.bounds) !== JSON.stringify(still.bounds))
        void this.placeOutput(false);
      return;
    }

    // Never move a live output onto another screen (it could cover the console): switch it off instead.
    const fallback = displays.find((d) => !d.isPrimary) ?? displays[0] ?? null;
    if (outputEnabled) {
      this.lostOutputId = prevId;
      this.set({
        displays,
        selectedDisplayId: fallback?.id ?? null,
        outputEnabled: false,
        status: "출력 모니터 연결이 끊겨 영상 출력을 껐습니다 · 다시 연결되면 자동으로 켭니다",
      });
      void sendCommand({ op: "setOutput", bounds: null }).catch(() => {});
      return;
    }
    this.set({ displays, selectedDisplayId: fallback?.id ?? null });
  }

  selectDisplay(id: string) {
    this.lostOutputId = null;
    this.set({ selectedDisplayId: id });
    if (this.state.outputEnabled) void this.placeOutput();
  }

  private get selectedDisplay() {
    return this.state.displays.find((d) => d.id === this.state.selectedDisplayId) ?? null;
  }

  async setOutputEnabled(enabled: boolean) {
    this.lostOutputId = null;
    await this.applyOutputEnabled(enabled);
  }

  private async applyOutputEnabled(enabled: boolean, status?: string, refocus = true) {
    if (!enabled) {
      this.set({ outputEnabled: false });
      await sendCommand({ op: "setOutput", bounds: null }).catch(() => {});
      return;
    }
    const display = this.selectedDisplay;
    if (!display) {
      this.set({ outputEnabled: false, status: "출력할 디스플레이를 선택하세요" });
      return;
    }
    this.set({ outputEnabled: true, status: status ?? `출력: ${display.label}` });
    await this.placeOutput(refocus);
  }

  private async placeOutput(refocus = true) {
    const display = this.selectedDisplay;
    if (!display) return;
    try {
      await sendCommand({ op: "setOutput", bounds: display.bounds });
    } catch (e) {
      this.set({ status: String(e) });
      return;
    }
    // The new output window can take keyboard focus; hand it back so hotkeys keep working.
    // Automatic placements skip this so they never pull focus from another app (e.g. slides).
    if (refocus) setTimeout(() => void getCurrentWindow().setFocus().catch(() => {}), 250);
  }

  escape() {
    if (this.state.outputEnabled) {
      void this.setOutputEnabled(false);
      return true;
    }
    return false;
  }

  // ---- Cue settings --------------------------------------------------

  private applyEdit(item: PlaylistItem, result: EditResult) {
    if (!result.ok) {
      this.set({ cueEditMessage: result.message, status: result.message });
      return false;
    }
    this.updateItem(item.id, result.item);
    if (item.id === this.state.selectedId) this.set({ cueEditMessage: null });
    return true;
  }

  markCurrentCue(isIn: boolean) {
    const item = this.current;
    if (!this.state.cueActive || !item) {
      this.set({ status: "재생 중이거나 일시정지된 큐에서만 지정할 수 있습니다" });
      return;
    }
    const pos = Math.round(this.state.positionMs);
    const result = isIn ? trySetInPoint(item, pos) : trySetOutPoint(item, pos);
    if (!this.applyEdit(item, result) || !result.ok) return;
    const n = this.number(item);
    this.set({
      status: isIn
        ? `${n}번 시작 지점 ${formatCue(result.item.inPointMs)} · 다음 재생부터 적용`
        : result.item.outPointMs !== null
          ? `${n}번 종료 지점 ${formatCue(result.item.outPointMs)} · 다음 재생부터 적용`
          : `${n}번 종료 지점: 파일 끝`,
    });
  }

  commitInPoint(text: string) {
    const item = this.selected;
    if (!item) return;
    if (!text.trim()) return void this.applyEdit(item, trySetInPoint(item, 0));
    const ms = parseDuration(text, 1000);
    this.applyEdit(
      item,
      ms === null ? { ok: false, message: "시간 형식을 확인하세요. 예: 90, 1:30, 1:30.5" } : trySetInPoint(item, ms),
    );
  }

  commitOutPoint(text: string) {
    const item = this.selected;
    if (!item) return;
    if (!text.trim()) return void this.applyEdit(item, trySetOutPoint(item, null));
    const ms = parseDuration(text, 1000);
    this.applyEdit(
      item,
      ms === null ? { ok: false, message: "시간 형식을 확인하세요. 예: 90, 1:30, 1:30.5" } : trySetOutPoint(item, ms),
    );
  }

  commitFade(text: string, which: "in" | "out") {
    const item = this.selected;
    if (!item) return;
    const ms = text.trim() ? parseSeconds(text) : 0;
    this.applyEdit(item, trySetFade(item, ms, which));
  }

  clearTrim() {
    const item = this.selected;
    if (!item) return;
    this.updateItem(item.id, { inPointMs: 0, outPointMs: null });
    this.set({ cueEditMessage: null });
  }

  setEndAction(action: CueEndAction) {
    const item = this.selected;
    if (!item) return;
    this.updateItem(item.id, { endAction: action });
    this.set({ cueEditMessage: null });
    // Loop switched off mid-play: leave at the end of this pass.
    if (item.id === this.state.currentId && this.loopActive && action !== "loop") {
      this.loopActive = false;
      void sendCommand({ op: "setLoop", looped: false }).catch(() => {});
    }
  }

  // ---- Schedules -----------------------------------------------------

  setScheduleDelayMode(delay: boolean) {
    const patch: Partial<State> = { scheduleDelayMode: delay, scheduleError: null };
    if (!delay && !this.state.scheduleClockText.trim()) {
      // Suggest the next 5-minute mark at least 10 minutes away.
      const t = new Date(Date.now() + 10 * 60_000);
      const minutes = Math.ceil(t.getMinutes() / 5) * 5;
      t.setMinutes(minutes, 0, 0);
      patch.scheduleClockText = `${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
    }
    this.set(patch);
  }

  setScheduleDelayText(v: string) {
    this.set({ scheduleDelayText: v });
  }

  setScheduleClockText(v: string) {
    this.set({ scheduleClockText: v });
  }

  scheduleSelected() {
    this.set({ scheduleError: null });
    const item = this.selected;
    if (!item) return;
    const now = Date.now();
    let target: number;
    if (this.state.scheduleDelayMode) {
      const ms = parseDuration(this.state.scheduleDelayText, 60_000);
      if (ms === null || ms < 1000) {
        this.set({ scheduleError: "분 단위로 입력하세요. 예: 10 (10분), 2:30 (2분 30초), 1:00:00 (1시간)" });
        return;
      }
      target = now + ms;
    } else {
      const secs = parseClock(this.state.scheduleClockText);
      if (secs === null) {
        this.set({ scheduleError: "24시간제로 입력하세요. 예: 19:30, 19:30:15" });
        return;
      }
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      target = d.getTime() + secs * 1000;
      if (target <= now + 1000) target += 86_400_000;
    }
    this.updateItem(item.id, { scheduledAt: target });
    this.set({ status: `${this.number(item)}번 예약: ${formatClock(new Date(target))}` });
  }

  cancelSchedule() {
    const item = this.selected;
    if (!item || item.scheduledAt === null) return;
    this.updateItem(item.id, { scheduledAt: null });
    this.set({ status: `${this.number(item)}번 예약 취소` });
  }

  nextSchedule() {
    let next: PlaylistItem | null = null;
    for (const i of this.state.items)
      if (i.scheduledAt !== null && (next === null || i.scheduledAt < next.scheduledAt!)) next = i;
    return next;
  }

  closeWarning(): { title: string; lines: string[] } | null {
    const current = this.state.cueActive ? this.current : null;
    const next = this.nextSchedule();
    if (!current && !next) return null;

    const lines: string[] = [];
    if (current) {
      const n = this.number(current);
      lines.push(
        this.state.holding
          ? `${n}번 큐의 마지막 장면을 띄워 두고 있습니다.`
          : this.state.playing
            ? `${n}번 큐를 재생하고 있습니다.`
            : `${n}번 큐가 일시정지돼 있습니다.`,
      );
    }
    if (next) {
      const others = this.state.items.filter((i) => i.scheduledAt !== null).length - 1;
      const lead = `${this.number(next)}번 큐가 ${formatClock(new Date(next.scheduledAt!))}에 재생 예약돼 있습니다`;
      lines.push(others > 0 ? `${lead} (그 외 ${others}개).` : `${lead}.`);
    }
    const lost = "예약이 실행되지 않고, 다시 켜도 복원되지 않습니다";
    lines.push(
      current && next
        ? `종료하면 소리와 영상 출력이 바로 꺼지고, ${lost}.`
        : current
          ? "종료하면 소리와 영상 출력이 바로 꺼집니다."
          : `종료하면 ${lost}.`,
    );

    const title = current && next ? "재생 중인 큐와 예약이 있습니다" : current ? "재생 중인 큐가 있습니다" : "예약이 남아 있습니다";
    return { title, lines };
  }

  selectNextScheduled() {
    const next = this.nextSchedule();
    if (next) this.set({ selectedId: next.id, cuePanelOpen: true });
  }

  countdown(item: PlaylistItem) {
    return item.scheduledAt === null ? "" : formatCountdown(item.scheduledAt - this.state.now);
  }

  isImminent(item: PlaylistItem) {
    return item.scheduledAt !== null && item.scheduledAt - this.state.now <= SCHEDULE_IMMINENT_MS;
  }

  scheduleTooltip(item: PlaylistItem) {
    return item.scheduledAt === null ? "" : `${formatClock(new Date(item.scheduledAt))} 재생 예약`;
  }

  private onScheduleTick() {
    const now = Date.now();
    let due: PlaylistItem | null = null;
    let missed: PlaylistItem | null = null;
    const cleared: string[] = [];

    for (const item of this.state.items) {
      if (item.scheduledAt === null || now < item.scheduledAt) continue;
      cleared.push(item.id);
      // PC slept or the clock jumped: firing minutes late would surprise the room.
      if (now - item.scheduledAt > SCHEDULE_MISS_GRACE_MS) missed = item;
      else if (!due || item.scheduledAt >= due.scheduledAt!) due = item;
    }

    if (cleared.length > 0)
      this.set({
        items: this.state.items.map((i) => (cleared.includes(i.id) ? { ...i, scheduledAt: null } : i)),
      });

    const hasPending = this.state.items.some((i) => i.scheduledAt !== null);
    if (hasPending || cleared.length > 0) this.set({ now });

    if (due) {
      const idx = this.indexOf(due.id);
      if (idx >= 0) void this.playAt(idx, "예약 실행");
    } else if (missed) {
      this.set({ status: `${this.number(missed)}번 예약 시각이 지나 실행하지 않았습니다` });
    }

    const awake = hasPending || (this.state.cueActive && this.state.playing);
    if (awake !== this.keepAwake) {
      this.keepAwake = awake;
      void setKeepAwake(awake).catch(() => {});
    }
  }

  // ---- Cue engine ----------------------------------------------------

  async playAt(index: number, statusPrefix?: string): Promise<boolean> {
    const item = this.state.items[index];
    if (!item) return false;
    if (this.state.engine !== "ready") {
      this.set({
        status: this.state.engine === "failed" ? "재생 엔진을 시작하지 못했습니다" : "재생 엔진을 준비하는 중입니다",
      });
      return false;
    }
    const token = ++this.playToken;
    if (!(await fileExists(item.filePath))) {
      if (token !== this.playToken) return false;
      this.set({ selectedId: item.id, status: `파일을 찾을 수 없습니다: ${item.displayName}` });
      return false;
    }
    if (token !== this.playToken) return false;

    this.clearSeekHold();
    this.resetCueRuntime();
    this.loopActive = item.endAction === "loop";
    this.activeFadeInMs = item.fadeInMs;
    this.cueGain = this.activeFadeInMs > 0 ? 0 : 1;
    this.cueStartedAt = performance.now();
    if (this.activeFadeInMs > 0) this.fadeInWatch.restart();
    this.sentEndMs = item.outPointMs;
    this.clockPos = item.inPointMs;
    this.clockAt = performance.now();

    const verb = this.loopActive ? "반복 재생" : "재생";
    let status = `${verb}: ${item.displayName}`;
    if (statusPrefix) status = `${statusPrefix} · ${status}`;
    if (isVideo(item) && !this.state.outputEnabled) status += " · 영상 출력 꺼짐";
    this.playStatus = status;

    this.set({
      currentId: item.id,
      selectedId: item.id,
      cueActive: true,
      playing: true,
      holding: false,
      positionMs: item.inPointMs,
      durationMs: item.durationMs > 0 ? item.durationMs : 0,
      status,
      cueEditMessage: null,
    });
    this.applyVolume();

    try {
      await sendCommand({
        op: "load",
        path: item.filePath,
        startMs: item.inPointMs,
        endMs: item.outPointMs,
        video: isVideo(item),
        loop: this.loopActive,
      });
      return true;
    } catch (e) {
      if (token === this.playToken) this.finishStopped(String(e));
      return false;
    }
  }

  private estimate() {
    const { playing } = this.state;
    if (!playing) return this.clockPos;
    return this.clockPos + Math.min(performance.now() - this.clockAt, 500);
  }

  private onCueTick() {
    const item = this.current;
    const { cueActive, holding, playing, durationMs, autoAdvance } = this.state;
    if (!cueActive || holding || !item || !playing) return;

    const est = this.estimate();
    const jumped = this.lastEstimateMs >= 0 && Math.abs(est - this.lastEstimateMs) > SEEK_JUMP_THRESHOLD_MS;
    this.lastEstimateMs = est;

    const length = durationMs > 0 ? durationMs : item.durationMs;
    const action = resolveEndAction(item, autoAdvance);

    // Out point only fires when playback runs into it, not when the operator
    // sets it at the current spot or jumps past it with the seek bar.
    const outMs =
      item.outPointMs !== null && (length <= 0 || item.outPointMs < length) ? item.outPointMs : -1;
    if (outMs !== this.armedOutMs || jumped || !this.outArmed)
      this.outArmed = outMs >= 0 && est < outMs - OUT_ARM_MARGIN_MS;
    this.armedOutMs = outMs;

    if (!this.loopActive) {
      const wantEnd = this.outArmed ? outMs : null;
      if (wantEnd !== this.sentEndMs) {
        this.sentEndMs = wantEnd;
        void sendCommand({ op: "setEnd", endMs: wantEnd }).catch(() => {});
      }
    }

    let cueEnd: number;
    let endTracked: boolean;
    if (this.loopActive) {
      cueEnd = length;
      endTracked = false;
    } else if (outMs >= 0) {
      cueEnd = outMs;
      endTracked = this.outArmed;
    } else {
      cueEnd = length;
      endTracked = length > 0;
    }

    const inGain = fadeInGain(this.fadeInWatch.ms, this.activeFadeInMs);
    const outGain =
      item.fadeOutMs > 0 && endTracked && action !== "loop" ? fadeOutGain(cueEnd - est, item.fadeOutMs) : 1;
    let stopGain = 1;
    if (this.fadeStopWatch) {
      if (this.fadeStopWatch.ms >= this.state.fadeStopMs) {
        this.stop();
        return;
      }
      stopGain = fadeStopGain(this.fadeStopWatch.ms, this.state.fadeStopMs);
    }

    this.cueGain = inGain * outGain * stopGain;
    this.applyVolume();
  }

  /** The cue reached its end (file end or out point). */
  private completeCue() {
    const item = this.current;
    if (!item) return;
    if (this.fadeStopWatch) {
      this.stop();
      return;
    }

    switch (resolveEndAction(item, this.state.autoAdvance)) {
      case "loop":
        // A file that ends instantly would otherwise restart in a tight loop.
        if (this.loopActive && performance.now() - this.cueStartedAt < 1500) {
          this.finishStopped(`반복할 수 없는 파일입니다: ${item.displayName}`);
          return;
        }
        void this.playAt(this.indexOf(item.id));
        return;
      case "hold":
        this.enterHold();
        return;
      case "next": {
        const next = this.indexOf(item.id) + 1;
        if (next >= this.state.items.length) {
          this.finishList();
          return;
        }
        void this.playAt(next).then((ok) => {
          if (!ok && this.state.cueActive && this.state.currentId === item.id)
            this.finishStopped(this.state.status);
        });
        return;
      }
      default:
        this.finishStopped("재생 완료");
    }
  }

  private enterHold() {
    void sendCommand({ op: "pause" }).catch(() => {});
    this.fadeInWatch.stop();
    this.set({ holding: true, playing: false, status: HOLD_STATUS });
  }

  private finishStopped(status: string) {
    this.endCueRuntime();
    void sendCommand({ op: "stop" }).catch(() => {});
    this.set({ status });
    this.applyVolume();
  }

  private finishList() {
    this.endCueRuntime();
    void sendCommand({ op: "stop" }).catch(() => {});
    this.set({ currentId: null, status: "목록 끝" });
    this.applyVolume();
  }

  private endCueRuntime() {
    this.resetCueRuntime();
    this.set({ cueActive: false, playing: false, holding: false });
  }

  private resetCueRuntime() {
    this.fadeStopWatch = null;
    this.fadeInWatch.reset();
    this.activeFadeInMs = 0;
    this.loopActive = false;
    this.outArmed = false;
    this.armedOutMs = Number.MIN_SAFE_INTEGER;
    this.lastEstimateMs = -1;
    this.cueGain = 1;
    if (this.state.fadingOut) this.set({ fadingOut: false });
  }
}
