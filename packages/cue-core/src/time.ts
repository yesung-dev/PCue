/** Time formatting/parsing — same rules as the legacy WPF `TimeFormat`. */

const pad2 = (n: number) => n.toString().padStart(2, "0");

/** "1:23", "1:23.4", "1:02:03" — tenths only when non-zero. */
export function formatCue(ms: number): string {
  if (ms < 0) ms = 0;
  const tenths = Math.floor((ms + 50) / 100);
  const totalSeconds = Math.floor(tenths / 10);
  const fraction = tenths % 10;
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor(totalSeconds / 60) % 60;
  const s = totalSeconds % 60;
  const core = h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
  return fraction === 0 ? core : `${core}.${fraction}`;
}

/** "1.5" style seconds. */
export function formatSeconds(ms: number): string {
  const v = Math.round((ms / 1000) * 10) / 10;
  return Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1);
}

/** "mm:ss" or "h:mm:ss". */
export function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

/** Rounds up so the display never sits on 00:00 before firing. */
export function formatCountdown(remainingMs: number): string {
  const total = Math.ceil(Math.max(0, remainingMs) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

export function formatClock(at: Date, now = new Date()): string {
  const time = `${pad2(at.getHours())}:${pad2(at.getMinutes())}:${pad2(at.getSeconds())}`;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days === 0) return time;
  if (days === 1) return `내일 ${time}`;
  return `${at.getMonth() + 1}/${at.getDate()} ${time}`;
}

/**
 * Parses "90", "1:30", "1:30.5", "1:02:03" (comma accepted as decimal point).
 * A bare number is multiplied by `bareUnitMs`.
 */
export function parseDuration(text: string, bareUnitMs: number): number | null {
  if (!text.trim()) return null;
  const parts = text.trim().replace(/,/g, ".").split(":");
  if (parts.length > 3) return null;

  const values: number[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    const isLast = i === parts.length - 1;
    if (!part || (!isLast && part.includes("."))) return null;
    if (!/^\d+(\.\d+)?$|^\.\d+$/.test(part)) return null;
    const value = Number(part);
    if (i > 0 && value >= 60) return null;
    values.push(value);
  }

  const totalMs =
    parts.length === 1
      ? values[0] * bareUnitMs
      : values.reduce((acc, v) => acc * 60 + v, 0) * 1000;
  if (totalMs > 86_400_000) return null;
  return Math.round(totalMs);
}

/** Seconds with optional decimals ("1.5", "1,5", "2초"). */
export function parseSeconds(text: string): number | null {
  let s = text.trim().replace(/,/g, ".");
  if (!s) return null;
  if (s.endsWith("초")) s = s.slice(0, -1).trimEnd();
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(s)) return null;
  const seconds = Number(s);
  if (seconds < 0 || seconds > 3600) return null;
  return Math.round(seconds * 1000);
}

/** 24h time of day: "19:30", "19:30:15", "1930", "19.30", "9". Returns seconds since midnight. */
export function parseClock(text: string): number | null {
  const s = text.trim().replace(/\./g, ":");
  if (!s) return null;
  let h: number;
  let m = 0;
  let sec = 0;

  if (!s.includes(":")) {
    if (!/^\d+$/.test(s)) return null;
    if (s.length <= 2) h = Number(s);
    else if (s.length <= 4) {
      h = Number(s.slice(0, -2));
      m = Number(s.slice(-2));
    } else return null;
  } else {
    const parts = s.split(":");
    if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
    h = Number(parts[0]);
    m = Number(parts[1]);
    if (parts.length === 3) sec = Number(parts[2]);
  }

  if (h < 0 || h > 23 || m < 0 || m > 59 || sec < 0 || sec > 59) return null;
  return h * 3600 + m * 60 + sec;
}
