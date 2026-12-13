import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** Segoe Fluent Icons code points used by the legacy app. */
export const G = {
  add: "\uE710",
  remove: "\uE738",
  open: "\uE8E5",
  save: "\uE74E",
  up: "\uE74A",
  down: "\uE74B",
  refresh: "\uE72C",
  volume: "\uE767",
  mute: "\uE74F",
  play: "\uE768",
  pause: "\uE769",
  stop: "\uE71A",
  previous: "\uE892",
  next: "\uE893",
  minimize: "\uE921",
  maximize: "\uE922",
  restore: "\uE923",
  close: "\uE8BB",
  settings: "\uE713",
  clock: "\uE823",
  keyboard: "\uE765",
  warning: "\uE7BA",
} as const;

/** Hover hint shown by <Tooltip />: one short line, plus the shortcut key if there is one. */
export const tipAttrs = (tip?: string, key?: string) =>
  tip ? { "data-tip": tip, ...(key ? { "data-tip-key": key } : {}) } : {};

type TipState = { text: string; key: string | null; x: number; y: number; below: boolean };

const TIP_DELAY_MS = 450;

/** One themed tooltip for the whole app, replacing native `title` (inconsistent delay and look). */
export function Tooltip() {
  const [tip, setTip] = useState<TipState | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const target = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const hide = () => {
      clearTimeout(timer.current);
      target.current = null;
      setTip(null);
    };
    const over = (e: PointerEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-tip]") ?? null;
      if (el === target.current) return;
      hide();
      if (!el) return;
      target.current = el;
      timer.current = window.setTimeout(() => {
        if (target.current !== el || !el.isConnected || el.closest(".dropdown.open")) return;
        if (document.body.classList.contains("reordering")) return;
        const r = el.getBoundingClientRect();
        const below = r.bottom + 44 < window.innerHeight;
        setTip({
          text: el.dataset.tip ?? "",
          key: el.dataset.tipKey ?? null,
          x: r.left + r.width / 2,
          y: below ? r.bottom + 6 : r.top - 6,
          below,
        });
      }, TIP_DELAY_MS);
    };
    const leave = (e: PointerEvent) => {
      if (!e.relatedTarget) hide();
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", leave);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", hide, true);
    document.addEventListener("wheel", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("keydown", hide, true);
      document.removeEventListener("wheel", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  const ref = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    if (!tip || !ref.current) return setShift(0);
    const r = ref.current.getBoundingClientRect();
    const left = r.left - shift;
    const right = r.right - shift;
    const margin = 8;
    if (left < margin) setShift(margin - left);
    else if (right > window.innerWidth - margin) setShift(window.innerWidth - margin - right);
    else setShift(0);
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={ref}
      className="tooltip"
      style={{
        left: tip.x + shift,
        top: tip.y,
        transform: `translate(-50%, ${tip.below ? "0" : "-100%"})`,
      }}
    >
      <span>{tip.text}</span>
      {tip.key && <kbd>{tip.key}</kbd>}
    </div>
  );
}

export function Glyph({ g, size, color }: { g: string; size?: number; color?: string }) {
  return (
    <span className="glyph" style={{ fontSize: size, color }}>
      {g}
    </span>
  );
}

const Chevron = () => (
  <svg width="10" height="6" viewBox="0 0 10 6" fill="none">
    <path d="M1 1l4 4 4-4" stroke="var(--muted)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const Tick = () => (
  <svg width="10" height="8" viewBox="0 0 10 8" fill="none">
    <path d="M1 4l3 3 5-6" stroke="var(--on-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export function Checkbox({
  checked,
  onChange,
  children,
  small,
  tip,
  tipKey,
  style,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
  small?: boolean;
  tip?: string;
  tipKey?: string;
  style?: CSSProperties;
}) {
  return (
    <label
      className={`check${checked ? " checked" : ""}${small ? " small" : ""}`}
      {...tipAttrs(tip, tipKey)}
      style={style}
      onClick={(e) => {
        e.preventDefault();
        onChange(!checked);
      }}
    >
      <span className="check-box">
        <Tick />
      </span>
      {children}
    </label>
  );
}

export type Option<T> = { value: T; label: string };

export function Dropdown<T>({
  options,
  value,
  onChange,
  width,
  height = 30,
  tip,
  tipKey,
  placeholder,
}: {
  options: Option<T>[];
  value: T | null;
  onChange: (v: T) => void;
  width?: number | string;
  height?: number;
  tip?: string;
  tipKey?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    setUp(window.innerHeight - rect.bottom < options.length * 36 + 16 && rect.top > window.innerHeight / 2);
  }, [open, options.length]);

  return (
    <div className={`dropdown${open ? " open" : ""}`} ref={ref} style={{ width, height }} {...tipAttrs(tip, tipKey)}>
      <button className="dropdown-toggle" onClick={() => setOpen(!open)}>
        {current?.label ?? placeholder ?? ""}
        <Chevron />
      </button>
      {open && (
        <div className={`dropdown-menu${up ? " up" : ""}`}>
          {options.map((o, i) => (
            <button
              key={i}
              className={`dropdown-item${o.value === value ? " selected" : ""}`}
              onClick={() => {
                setOpen(false);
                onChange(o.value);
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Text box that commits on Enter or blur and reverts on Escape (legacy TextBoxCommit). */
export function CommitInput({
  value,
  onCommit,
  placeholder,
  tip,
  tipKey,
  disabled,
}: {
  value: string;
  onCommit: (text: string) => void;
  placeholder?: string;
  tip?: string;
  tipKey?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(value);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(value);
  }, [value]);

  const commit = () => {
    editing.current = false;
    if (text !== value) onCommit(text);
    else setText(value);
  };

  return (
    <input
      className="textbox"
      value={text}
      placeholder={placeholder}
      {...tipAttrs(tip, tipKey)}
      disabled={disabled}
      spellCheck={false}
      onFocus={() => (editing.current = true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          commit();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          editing.current = false;
          setText(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** Bound text box; Enter fires `onEnter` (schedule inputs). */
export function TextInput({
  value,
  onChange,
  onEnter,
  placeholder,
  tip,
}: {
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  placeholder?: string;
  tip?: string;
}) {
  return (
    <input
      className="textbox"
      value={value}
      placeholder={placeholder}
      {...tipAttrs(tip)}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          onEnter?.();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

type SliderProps = {
  value: number;
  max: number;
  small?: boolean;
  width?: number;
  markers?: number[];
  disabled?: boolean;
  onStart?: () => boolean | void;
  onChange: (v: number) => void;
  onEnd?: (v: number) => void;
  onCancel?: () => void;
  tip?: string;
  tipKey?: string;
};

/** Pointer-captured slider; the thumb moves to the click point like WPF IsMoveToPointEnabled. */
export function Slider({ value, max, small, width, markers, disabled, onStart, onChange, onEnd, onCancel, tip, tipKey }: SliderProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef(false);
  const pad = small ? 0 : 8;
  const frac = max > 0 ? Math.min(Math.max(value / max, 0), 1) : 0;

  const valueAt = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const w = rect.width - pad * 2;
    const f = w > 0 ? (clientX - rect.left - pad) / w : 0;
    return Math.min(Math.max(f, 0), 1) * max;
  };

  const left = (f: number) => `calc(${pad}px + (100% - ${pad * 2}px) * ${f})`;

  return (
    <div
      ref={ref}
      className={`slider${small ? " small" : ""}${dragging ? " dragging" : ""}`}
      style={{ width, opacity: disabled ? 0.4 : undefined }}
      {...tipAttrs(tip, tipKey)}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0 || max <= 0) return;
        if (onStart && onStart() === false) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = true;
        setDragging(true);
        onChange(valueAt(e.clientX));
      }}
      onPointerMove={(e) => {
        if (drag.current) onChange(valueAt(e.clientX));
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        drag.current = false;
        setDragging(false);
        onEnd?.(valueAt(e.clientX));
      }}
      onLostPointerCapture={() => {
        if (!drag.current) return;
        drag.current = false;
        setDragging(false);
        onCancel?.();
      }}
    >
      <div className="track" />
      {markers
        ?.filter((m) => m >= 0 && max > 0 && m <= max)
        .map((m, i) => <div key={i} className="marker" style={{ left: left(m / max) }} />)}
      <div className="fill" style={{ width: `calc((100% - ${pad * 2}px) * ${frac})` }} />
      <div className="thumb" style={{ left: left(frac) }} />
    </div>
  );
}
