/** Playlist / cue domain shared by every PCue frontend. No DOM, no engine calls. */

import { formatCue, formatSeconds, formatTime } from "./time";

export * from "./time";

export const MIN_PLAY_LENGTH_MS = 500;
export const MAX_FADE_MS = 60_000;

export type SourceType = "음원" | "영상" | "기타";
export type CueEndAction = "default" | "next" | "stop" | "hold" | "loop";

export type PlaylistItem = {
  id: string;
  filePath: string;
  displayName: string;
  sourceType: SourceType;
  /** -1 while unknown. */
  durationMs: number;
  inPointMs: number;
  /** null = play to the end of the file. */
  outPointMs: number | null;
  fadeInMs: number;
  fadeOutMs: number;
  /** 0–100 relative to the master volume. Default 100. */
  volume: number;
  endAction: CueEndAction;
  /** Epoch ms. */
  scheduledAt: number | null;
};

const AUDIO = ["mp3", "wav", "flac", "m4a", "aac", "ogg", "wma"];
const VIDEO = ["mp4", "mkv", "mov", "avi", "wmv", "webm", "m4v"];

export const MEDIA_EXTENSIONS = [...AUDIO, ...VIDEO];
export const AUDIO_EXTENSIONS = AUDIO;
export const VIDEO_EXTENSIONS = VIDEO;

function extension(path: string): string {
  const name = path.replace(/^.*[/\\]/, "");
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function isSupportedMedia(path: string): boolean {
  return MEDIA_EXTENSIONS.includes(extension(path));
}

export function resolveSourceType(path: string): SourceType {
  const ext = extension(path);
  if (AUDIO.includes(ext)) return "음원";
  if (VIDEO.includes(ext)) return "영상";
  return "기타";
}

export function createItem(filePath: string, id: string): PlaylistItem {
  return {
    id,
    filePath,
    displayName: filePath.replace(/^.*[/\\]/, ""),
    sourceType: resolveSourceType(filePath),
    durationMs: -1,
    inPointMs: 0,
    outPointMs: null,
    fadeInMs: 0,
    fadeOutMs: 0,
    volume: 100,
    endAction: "default",
    scheduledAt: null,
  };
}

export const isVideo = (item: PlaylistItem) => item.sourceType === "영상";

export const hasTrim = (item: PlaylistItem) => item.inPointMs > 0 || item.outPointMs !== null;
export const hasFade = (item: PlaylistItem) => item.fadeInMs > 0 || item.fadeOutMs > 0;
export const hasCueVolume = (item: PlaylistItem) => item.volume !== 100;

/** Trimmed length, or -1 while the duration is unknown. */
export function playLengthMs(item: PlaylistItem): number {
  if (item.durationMs <= 0) return -1;
  const end = item.outPointMs !== null ? Math.min(item.outPointMs, item.durationMs) : item.durationMs;
  return Math.max(0, end - item.inPointMs);
}

export const durationText = (item: PlaylistItem) =>
  item.durationMs < 0 ? "--:--" : formatTime(item.durationMs);

export function listDurationText(item: PlaylistItem): string {
  const len = playLengthMs(item);
  return hasTrim(item) && len >= 0 ? formatTime(len) : durationText(item);
}

export function playLengthText(item: PlaylistItem): string {
  if (item.durationMs < 0) return "길이 --:--";
  return hasTrim(item)
    ? `재생 길이 ${formatTime(playLengthMs(item))} · 원본 ${durationText(item)}`
    : `길이 ${durationText(item)}`;
}

export const trimText = (item: PlaylistItem) =>
  `구간 ${formatCue(item.inPointMs)} – ${item.outPointMs !== null ? formatCue(item.outPointMs) : "끝"}`;

export function fadeSummary(item: PlaylistItem): string {
  const parts: string[] = [];
  if (item.fadeInMs > 0) parts.push(`페이드 인 ${formatSeconds(item.fadeInMs)}초`);
  if (item.fadeOutMs > 0) parts.push(`페이드 아웃 ${formatSeconds(item.fadeOutMs)}초`);
  return parts.join(" · ");
}

const END_BADGE: Record<CueEndAction, string> = {
  default: "",
  next: "다음",
  stop: "정지",
  hold: "멈춤",
  loop: "반복",
};

export const endActionBadge = (item: PlaylistItem) => END_BADGE[item.endAction];

export function endActionTooltip(item: PlaylistItem): string {
  switch (item.endAction) {
    case "next":
      return "끝나면 다음 큐 재생";
    case "stop":
      return "끝나면 정지";
    case "hold":
      return isVideo(item) ? "끝나면 마지막 장면에서 멈춤" : "끝나면 정지 (음원)";
    case "loop":
      return "구간 반복 재생";
    default:
      return "";
  }
}

export type EndActionOption = { value: CueEndAction; label: string; description: string };

export const END_ACTION_OPTIONS: EndActionOption[] = [
  { value: "default", label: "기본 (자동 다음 설정 따름)", description: "재생 목록 위의 '자동 다음' 체크 상태를 따릅니다." },
  { value: "next", label: "다음 큐 재생", description: "끝나면 바로 다음 큐를 재생합니다." },
  { value: "stop", label: "정지", description: "끝나면 정지합니다. 출력 화면은 검정으로 바뀝니다." },
  {
    value: "hold",
    label: "마지막 장면에서 멈춤",
    description: "영상의 마지막 장면을 출력 화면에 띄운 채 멈춥니다. 음원은 정지와 같습니다. 정지·다음으로 해제합니다.",
  },
  { value: "loop", label: "반복 재생", description: "시작~종료 구간을 계속 반복합니다. 다음·정지·페이드 정지로 빠져나옵니다." },
];

export const FADE_STOP_OPTIONS = [1000, 2000, 3000, 5000, 8000, 10000].map((ms) => ({
  ms,
  label: `${ms / 1000}초`,
}));

export function resolveEndAction(item: PlaylistItem, autoAdvance: boolean): Exclude<CueEndAction, "default"> {
  if (item.endAction === "default") return autoAdvance ? "next" : "stop";
  if (item.endAction === "hold" && !isVideo(item)) return "stop";
  return item.endAction;
}

const roundToTenth = (ms: number) => Math.round(ms / 100) * 100;

export type EditResult = { ok: true; item: PlaylistItem } | { ok: false; message: string };

export function trySetInPoint(item: PlaylistItem, ms: number): EditResult {
  ms = roundToTenth(ms);
  if (ms <= 0) return { ok: true, item: { ...item, inPointMs: 0 } };
  if (item.durationMs > 0 && ms > item.durationMs - MIN_PLAY_LENGTH_MS)
    return { ok: false, message: `시작 지점이 파일 길이(${durationText(item)})를 넘습니다.` };
  if (item.outPointMs !== null && ms > item.outPointMs - MIN_PLAY_LENGTH_MS)
    return { ok: false, message: "시작 지점은 종료 지점보다 0.5초 이상 앞이어야 합니다." };
  return { ok: true, item: { ...item, inPointMs: ms } };
}

export function trySetOutPoint(item: PlaylistItem, ms: number | null): EditResult {
  if (ms === null) return { ok: true, item: { ...item, outPointMs: null } };
  ms = roundToTenth(ms);
  if (ms < item.inPointMs + MIN_PLAY_LENGTH_MS)
    return { ok: false, message: "종료 지점은 시작 지점보다 0.5초 이상 뒤여야 합니다." };
  // At (or past) the real end means "play to the end".
  const out = item.durationMs > 0 && ms >= item.durationMs - 50 ? null : ms;
  return { ok: true, item: { ...item, outPointMs: out } };
}

export function trySetFade(item: PlaylistItem, ms: number | null, which: "in" | "out"): EditResult {
  if (ms === null || ms > MAX_FADE_MS)
    return { ok: false, message: "페이드는 0~60초 사이의 초 단위로 입력하세요. 예: 2, 1.5" };
  return { ok: true, item: which === "in" ? { ...item, fadeInMs: ms } : { ...item, fadeOutMs: ms } };
}

/** Squared curves, as in the legacy cue engine. */
export const fadeInGain = (elapsedMs: number, fadeMs: number) => {
  if (fadeMs <= 0) return 1;
  const t = elapsedMs / fadeMs;
  return t >= 1 ? 1 : t * t;
};

export const fadeOutGain = (remainingMs: number, fadeMs: number) => {
  if (fadeMs <= 0 || remainingMs >= fadeMs) return 1;
  const r = Math.max(0, remainingMs) / fadeMs;
  return r * r;
};

export const fadeStopGain = (elapsedMs: number, fadeMs: number) => {
  const t = elapsedMs / Math.max(1, fadeMs);
  return t >= 1 ? 0 : (1 - t) * (1 - t);
};
