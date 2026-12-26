import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import {
  END_ACTION_OPTIONS,
  FADE_STOP_OPTIONS,
  endActionBadge,
  endActionTooltip,
  fadeSummary,
  formatCue,
  formatSeconds,
  formatTime,
  hasCueVolume,
  hasFade,
  hasTrim,
  listDurationText,
  playLengthText,
  resolveEndAction,
  trimText,
  type PlaylistItem,
} from "@pcue/cue-core";
import { onOpenedFiles } from "./engine";
import { Controller, type State } from "./controller";
import { Checkbox, CommitInput, Dropdown, G, Glyph, Slider, TextInput, Tooltip, tipAttrs as tip } from "./ui";
import logo from "./assets/logo.png";

const ctl = new Controller();
let updating = false;
const pad2 = (n: number) => n.toString().padStart(2, "0");

export default function App() {
  const s = useSyncExternalStore(ctl.subscribe, ctl.getState);
  const [splash, setSplash] = useState(true);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [closeWarning, setCloseWarning] = useState<{ title: string; lines: string[] } | null>(null);
  const [update, setUpdate] = useState<Update | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (import.meta.env.DEV) return;
    void check()
      .then((u) => u && setUpdate(u))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const unlisten = getCurrentWindow().onCloseRequested(async (e) => {
      if (updating) {
        e.preventDefault();
        return;
      }
      const warning = ctl.closeWarning();
      if (!warning) {
        await ctl.flushSave();
        return;
      }
      e.preventDefault();
      setCloseWarning(warning);
    });
    return () => void unlisten.then((f) => f());
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlistenDrop: (() => void) | undefined;
    let unlistenOpen: (() => void) | undefined;
    void (async () => {
      unlistenOpen = await onOpenedFiles(() => {
        if (!disposed) void ctl.ingestOpenedFiles();
      });
      unlistenDrop = await getCurrentWebview().onDragDropEvent((e) => {
        const p = e.payload;
        if (p.type === "enter" || p.type === "over") ctl.setDropActive(true);
        else if (p.type === "leave") ctl.setDropActive(false);
        else if (p.type === "drop") {
          ctl.setDropActive(false);
          void ctl.addPaths(p.paths);
        }
      });
      if (disposed) {
        unlistenOpen();
        unlistenDrop();
        return;
      }
      await ctl.init();
    })().finally(() => setTimeout(() => setSplash(false), 250));
    return () => {
      disposed = true;
      ctl.dispose();
      unlistenDrop?.();
      unlistenOpen?.();
    };
  }, []);

  useEffect(() => {
    const scrollSelected = () =>
      requestAnimationFrame(() => listRef.current?.querySelector(".row.selected")?.scrollIntoView({ block: "nearest" }));

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA") return;
      if (document.querySelector(".dropdown.open, .modal-backdrop")) return;
      const none = !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
      const ctrlOnly = e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;
      // Letters by physical key: with the Korean IME on, e.key is "ㄹ" or "Process" instead of "f".
      const key = e.code.startsWith("Key") ? e.code.slice(3) : e.key;
      let handled = true;
      switch (key) {
        case "F1":
          setShortcutsOpen((v) => !v);
          break;
        case "F":
          if (none) ctl.fadeStop();
          else handled = false;
          break;
        case "I":
          if (none) ctl.markCurrentCue(true);
          else handled = false;
          break;
        case "O":
          if (none) ctl.markCurrentCue(false);
          else handled = false;
          break;
        case "Z":
          if (ctrlOnly) ctl.undo();
          else handled = false;
          break;
        case "ArrowUp":
          ctl.selectPrevious();
          scrollSelected();
          break;
        case "ArrowDown":
          ctl.selectNext();
          scrollSelected();
          break;
        case "Enter":
          ctl.playSelected();
          break;
        case " ":
          ctl.pause();
          break;
        case "ArrowLeft":
          if (e.shiftKey) ctl.previous();
          else ctl.seekBy(-5000);
          break;
        case "ArrowRight":
          if (e.shiftKey) ctl.next();
          else ctl.seekBy(5000);
          break;
        case "Delete":
          ctl.removeSelected();
          break;
        case "Escape":
          handled = ctl.escape();
          break;
        default:
          handled = false;
      }
      if (handled) e.preventDefault();
    };

    const onContext = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("input")) e.preventDefault();
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("contextmenu", onContext);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("contextmenu", onContext);
    };
  }, []);

  return (
    <div className="window">
      <TitleBar s={s} shortcutsOpen={shortcutsOpen} setShortcutsOpen={setShortcutsOpen} />
      <div className="body">
        <div className="top">
          <Playlist s={s} listRef={listRef} />
          {s.cuePanelOpen && <CuePanel s={s} />}
        </div>
        <Transport s={s} />
      </div>
      <Tooltip />
      {update && !closeWarning && <UpdateDialog update={update} onClose={() => setUpdate(null)} />}
      {closeWarning && (
        <CloseWarning
          {...closeWarning}
          onCancel={() => setCloseWarning(null)}
          onConfirm={() => void ctl.flushSave().finally(() => void getCurrentWindow().destroy())}
        />
      )}
      <div className={`splash${splash ? "" : " hide"}`}>
        <img src={logo} alt="" />
        <div className="name">PCue</div>
        <div className="ko">피큐</div>
      </div>
    </div>
  );
}

/** Esc and backdrop clicks call `onDismiss`; without it the dialog can only be left through its buttons. */
function Modal({
  glyph,
  glyphColor,
  title,
  onDismiss,
  actions,
  children,
}: {
  glyph: string;
  glyphColor: string;
  title: string;
  onDismiss?: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>(".modal-btn")?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        dismiss.current?.();
      }
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, []);

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onDismiss?.()}>
      <div className="modal" role="alertdialog" aria-labelledby="modal-title" ref={ref}>
        <div className="modal-title" id="modal-title">
          <Glyph g={glyph} color={glyphColor} />
          {title}
        </div>
        <div className="modal-body">{children}</div>
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

function CloseWarning({
  title,
  lines,
  onCancel,
  onConfirm,
}: {
  title: string;
  lines: string[];
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      glyph={G.warning}
      glyphColor="var(--danger)"
      title={title}
      onDismiss={onCancel}
      actions={
        <>
          <button className="modal-btn" onClick={onCancel}>
            취소
          </button>
          <button className="modal-btn danger" onClick={onConfirm}>
            종료
          </button>
        </>
      }
    >
      {lines.map((line) => (
        <div key={line}>{line}</div>
      ))}
    </Modal>
  );
}

type UpdateStep = { kind: "ask" } | { kind: "downloading"; percent: number | null } | { kind: "failed"; message: string };

function UpdateDialog({ update, onClose }: { update: Update; onClose: () => void }) {
  const [step, setStep] = useState<UpdateStep>({ kind: "ask" });

  const install = async () => {
    updating = true;
    await ctl.flushSave();
    setStep({ kind: "downloading", percent: null });
    let total = 0;
    let received = 0;
    try {
      await update.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        else if (e.event === "Progress") {
          received += e.data.chunkLength;
          setStep({ kind: "downloading", percent: total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null });
        }
      });
      await relaunch();
    } catch (err) {
      updating = false;
      setStep({ kind: "failed", message: String(err) });
    }
  };

  if (step.kind === "downloading") {
    return (
      <Modal glyph={G.refresh} glyphColor="var(--accent)" title={`PCue ${update.version} 설치 중`}>
        <div>내려받는 중… {step.percent !== null ? `${step.percent}%` : ""}</div>
        <div className="modal-progress">
          <div style={{ width: `${step.percent ?? 0}%` }} />
        </div>
        <div>설치가 끝나면 앱이 자동으로 다시 켜집니다.</div>
      </Modal>
    );
  }

  if (step.kind === "failed") {
    return (
      <Modal
        glyph={G.warning}
        glyphColor="var(--danger)"
        title="업데이트하지 못했습니다"
        onDismiss={onClose}
        actions={
          <button className="modal-btn" onClick={onClose}>
            닫기
          </button>
        }
      >
        <div>{step.message}</div>
        <div>인터넷 연결을 확인한 뒤 앱을 다시 켜면 다시 안내합니다.</div>
      </Modal>
    );
  }

  return (
    <Modal
      glyph={G.refresh}
      glyphColor="var(--accent)"
      title="새 버전이 있습니다"
      onDismiss={onClose}
      actions={
        <>
          <button className="modal-btn" onClick={onClose}>
            나중에
          </button>
          <button className="modal-btn primary" onClick={() => void install()}>
            지금 업데이트
          </button>
        </>
      }
    >
      <div>
        PCue {update.version}을 설치할 수 있습니다. (지금 {update.currentVersion})
      </div>
      <div>업데이트하면 앱이 잠깐 꺼졌다가 다시 켜집니다.</div>
    </Modal>
  );
}

// ---- Title bar ---------------------------------------------------------

const SHORTCUTS: [string[], string][] = [
  [["Enter"], "선택한 큐 재생"],
  [["Space"], "일시정지 / 계속"],
  [["F"], "페이드 정지 · 한 번 더 누르면 즉시 정지"],
  [["I", "O"], "재생 중인 큐의 시작 / 종료 지점을 현재 위치로"],
  [["↑", "↓"], "목록 선택 이동"],
  [["←", "→"], "5초 뒤로 / 앞으로"],
  [["Shift", "←", "→"], "이전 / 다음 큐"],
  [["Delete"], "선택한 큐 제거"],
  [["Ctrl", "Z"], "제거·순서 변경 되돌리기"],
  [["Esc"], "영상 출력 끄기"],
];

function ShortcutsButton({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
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
  }, [open, setOpen]);

  return (
    <div className="shortcuts" ref={ref}>
      <button className={`icon-btn${open ? " on" : ""}`} {...(open ? {} : tip("단축키 보기", "F1"))} onClick={() => setOpen(!open)}>
        <Glyph g={G.keyboard} color={open ? "var(--accent)" : "var(--muted)"} />
      </button>
      {open && (
        <div className="shortcuts-pop">
          <div className="shortcuts-title">단축키</div>
          {SHORTCUTS.map(([keys, label]) => (
            <div className="shortcut-row" key={label}>
              <span className="keys">
                {keys.map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </span>
              <span className="shortcut-label">{label}</span>
            </div>
          ))}
          <div className="hint" style={{ marginTop: 8 }}>
            입력 칸에 글자를 쓰는 중에는 단축키가 동작하지 않습니다.
          </div>
        </div>
      )}
    </div>
  );
}

function TitleBar({
  s,
  shortcutsOpen,
  setShortcutsOpen,
}: {
  s: State;
  shortcutsOpen: boolean;
  setShortcutsOpen: (v: boolean) => void;
}) {
  const [maximized, setMaximized] = useState(false);
  const appWindow = getCurrentWindow();
  useEffect(() => {
    const sync = () => void appWindow.isMaximized().then(setMaximized);
    sync();
    const un = appWindow.onResized(sync);
    return () => void un.then((f) => f());
  }, []);

  const warn = s.engine === "failed" || s.engine === "restarting";

  return (
    <div className="titlebar" data-tauri-drag-region>
      <div className="titlebar-left" data-tauri-drag-region>
        <img className="brand-logo" src={logo} alt="" />
        <span className="brand-name">PCue</span>
        <span className="brand-ko">피큐</span>
        <span className="vsep" />
        <span className="section-label" style={{ marginRight: 8 }}>
          출력
        </span>
        <Dropdown
          width={210}
          options={s.displays.map((d) => ({ value: d.id, label: d.label }))}
          value={s.selectedDisplayId}
          onChange={(id) => ctl.selectDisplay(id)}
          placeholder="디스플레이 없음"
          tip="영상을 내보낼 모니터"
        />
        <button className="icon-btn" style={{ marginLeft: 6 }} {...tip("모니터 목록 새로고침")} onClick={() => void ctl.refreshDisplays()}>
          <Glyph g={G.refresh} />
        </button>
        <Checkbox
          checked={s.outputEnabled}
          onChange={(v) => void ctl.setOutputEnabled(v)}
          style={{ marginLeft: 6 }}
          tip={s.outputEnabled ? "영상 출력 끄기" : "선택한 모니터에 영상 띄우기"}
          tipKey={s.outputEnabled ? "Esc" : undefined}
        >
          영상 출력
        </Checkbox>
        <div className={`status-chip${warn ? " warn" : ""}`} {...tip(s.status)}>
          <span>{s.status}</span>
          {s.engine === "failed" && (
            <button className="link-btn" {...tip("재생 엔진 다시 켜기")} onClick={() => void ctl.restartEngine()}>
              다시 시작
            </button>
          )}
        </div>
      </div>
      <ShortcutsButton open={shortcutsOpen} setOpen={setShortcutsOpen} />
      <div className="caption">
        <button className="caption-btn" {...tip("최소화")} onClick={() => void appWindow.minimize()}>
          {G.minimize}
        </button>
        <button className="caption-btn" {...tip(maximized ? "이전 크기로" : "최대화")} onClick={() => void appWindow.toggleMaximize()}>
          {maximized ? G.restore : G.maximize}
        </button>
        <button className="caption-btn close" {...tip("닫기")} onClick={() => void appWindow.close()}>
          {G.close}
        </button>
      </div>
    </div>
  );
}

// ---- Playlist ------------------------------------------------------------

function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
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
  return { open, setOpen, ref };
}

function PlaylistOpenMenu({ s }: { s: State }) {
  const { open, setOpen, ref } = useMenu();
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  return (
    <div className={`library-menu dropdown${open ? " open" : ""}`} ref={ref}>
      <button
        className={`tool-btn${open ? " active" : ""}`}
        {...(open ? {} : tip("재생 목록 불러오기"))}
        onClick={() => {
          if (!open) void ctl.refreshLibrary();
          setOpen(!open);
        }}
      >
        <Glyph g={G.open} />
      </button>
      {open && (
        <div className="library-pop">
          <button
            className="library-action"
            disabled={s.items.length === 0 && !s.libraryId}
            onClick={() => {
              if (s.items.length === 0 && !s.libraryId) return;
              setOpen(false);
              if (s.items.length === 0) ctl.clearPlaylist();
              else setConfirmClear(true);
            }}
          >
            새 재생 목록
          </button>
          <div className="library-title">저장된 재생 목록</div>
          {s.library.length === 0 ? (
            <div className="library-empty">아직 저장한 목록이 없습니다</div>
          ) : (
            <div className="library-list">
              {s.library.map((e) => (
                <div key={e.id} className={`library-row${s.libraryId === e.id ? " current" : ""}`}>
                  <button
                    className="library-main"
                    onClick={() => {
                      setOpen(false);
                      void ctl.loadFromLibrary(e.id);
                    }}
                  >
                    <span className="library-name">{e.name}</span>
                    <span className="library-meta">{e.itemCount}개</span>
                  </button>
                  <button
                    className="library-del"
                    {...tip("저장 목록에서 삭제")}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setOpen(false);
                      setPendingDelete({ id: e.id, name: e.name });
                    }}
                  >
                    <Glyph g={G.remove} size={10} color="var(--danger)" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="library-sep" />
          <button
            className="library-action"
            onClick={() => {
              setOpen(false);
              void ctl.importPlaylistFile();
            }}
          >
            파일에서 불러오기…
          </button>
        </div>
      )}
      {pendingDelete && (
        <Modal
          glyph={G.warning}
          glyphColor="var(--danger)"
          title="저장 목록을 삭제할까요?"
          onDismiss={() => setPendingDelete(null)}
          actions={
            <>
              <button className="modal-btn" onClick={() => setPendingDelete(null)}>
                취소
              </button>
              <button
                className="modal-btn danger"
                onClick={() => {
                  const id = pendingDelete.id;
                  setPendingDelete(null);
                  void ctl.deleteLibrary(id);
                }}
              >
                삭제
              </button>
            </>
          }
        >
          <div>
            <em style={{ fontStyle: "normal", fontWeight: 600 }}>{pendingDelete.name}</em>을(를) 앱에서
            삭제합니다. 되돌릴 수 없습니다.
          </div>
          <div>지금 편집 중인 큐는 그대로 남습니다.</div>
        </Modal>
      )}
      {confirmClear && (
        <Modal
          glyph={G.warning}
          glyphColor="var(--danger)"
          title="재생 목록을 비울까요?"
          onDismiss={() => setConfirmClear(false)}
          actions={
            <>
              <button className="modal-btn" onClick={() => setConfirmClear(false)}>
                취소
              </button>
              <button
                className="modal-btn danger"
                onClick={() => {
                  setConfirmClear(false);
                  ctl.clearPlaylist();
                }}
              >
                비우기
              </button>
            </>
          }
        >
          <div>지금 목록의 큐가 모두 사라집니다. 저장하지 않은 변경은 복구할 수 없습니다.</div>
          {s.libraryName && <div>저장해 둔 ‘{s.libraryName}’ 자체는 지우지 않습니다.</div>}
        </Modal>
      )}
    </div>
  );
}

function PlaylistSaveMenu({
  s,
  onSaveAs,
}: {
  s: State;
  onSaveAs: () => void;
}) {
  const { open, setOpen, ref } = useMenu();
  const empty = s.items.length === 0;
  return (
    <div className={`library-menu dropdown${open ? " open" : ""}`} ref={ref}>
      <button
        className={`tool-btn${open ? " active" : ""}`}
        disabled={empty}
        {...(open || empty ? {} : tip(s.libraryId ? `저장 · ${s.libraryName}` : "재생 목록 저장"))}
        onClick={() => setOpen(!open)}
      >
        <Glyph g={G.save} />
      </button>
      {open && (
        <div className="library-pop save">
          {s.libraryId && (
            <button
              className="library-action primary"
              onClick={() => {
                setOpen(false);
                void ctl.saveLibrary();
              }}
            >
              저장 · {s.libraryName}
            </button>
          )}
          <button
            className="library-action"
            onClick={() => {
              setOpen(false);
              onSaveAs();
            }}
          >
            이름 붙여 저장…
          </button>
          <div className="library-sep" />
          <button
            className="library-action"
            onClick={() => {
              setOpen(false);
              void ctl.exportPlaylistFile();
            }}
          >
            파일로 내보내기…
          </button>
        </div>
      )}
    </div>
  );
}

function PlaylistNameModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState(ctl.getState().libraryName ?? "");
  const save = async () => {
    if (await ctl.saveLibraryAs(name)) onClose();
  };
  return (
    <Modal
      glyph={G.save}
      glyphColor="var(--accent)"
      title="재생 목록 이름"
      onDismiss={onClose}
      actions={
        <>
          <button className="modal-btn" onClick={onClose}>
            취소
          </button>
          <button className="modal-btn primary" onClick={() => void save()}>
            저장
          </button>
        </>
      }
    >
      <div>앱에 저장해 두고 나중에 목록에서 바로 불러올 수 있습니다.</div>
      <div style={{ marginTop: 10 }}>
        <TextInput
          value={name}
          placeholder="예: 2026 송년회"
          tip="재생 목록 이름"
          onChange={setName}
          onEnter={() => void save()}
        />
      </div>
    </Modal>
  );
}

function Playlist({ s, listRef }: { s: State; listRef: React.RefObject<HTMLDivElement | null> }) {
  const next = ctl.nextSchedule();
  const { drag, start } = useRowDrag(listRef);
  const dragFrom = drag ? s.items.findIndex((i) => i.id === drag.id) : -1;
  const [naming, setNaming] = useState(false);
  return (
    <div className="panel playlist">
      <div className="panel-header">
        <span className="panel-title">재생 목록</span>
        <span className="count-chip">{s.items.length}</span>
        {s.libraryName && (
          <span className="library-chip" {...tip("지금 열려 있는 저장 목록")}>
            {s.libraryName}
          </span>
        )}
        {next ? (
          <button
            className={`schedule-chip${ctl.isImminent(next) ? " imminent" : ""}`}
            {...tip(`${pad2(s.items.indexOf(next) + 1)}번 큐 선택 · ${ctl.scheduleTooltip(next)}`)}
            onClick={() => ctl.selectNextScheduled()}
          >
            <Glyph g={G.clock} />
            <span className="label">다음 예약</span>
            <span className="value">{ctl.countdown(next)}</span>
          </button>
        ) : (
          !s.libraryName && <span className="hint-inline">파일을 끌어다 놓아 추가</span>
        )}
        <span className="spacer" />
        <Checkbox
          small
          checked={s.autoAdvance}
          onChange={(v) => ctl.setAutoAdvance(v)}
          tip="큐가 끝나면 다음 큐 자동 재생"
          style={{ marginRight: 12 }}
        >
          자동 다음
        </Checkbox>
        <span className="vsep" style={{ height: 18, marginRight: 12 }} />
        <PlaylistOpenMenu s={s} />
        <PlaylistSaveMenu s={s} onSaveAs={() => setNaming(true)} />
        <span className="vsep" style={{ height: 18, marginRight: 6 }} />
        <button className="tool-btn" {...tip("파일 추가")} onClick={() => void ctl.addFiles()}>
          <Glyph g={G.add} color="var(--accent)" />
        </button>
        <button className="tool-btn" {...tip("선택한 큐 제거", "Delete")} disabled={!s.selectedId} onClick={() => ctl.removeSelected()}>
          <Glyph g={G.remove} color="var(--danger)" />
        </button>
        <button className="tool-btn" {...tip("위로 이동")} disabled={!s.selectedId} onClick={() => ctl.move(-1)}>
          <Glyph g={G.up} />
        </button>
        <button className="tool-btn" {...tip("아래로 이동")} disabled={!s.selectedId} onClick={() => ctl.move(1)}>
          <Glyph g={G.down} />
        </button>
        <button
          className={`tool-btn${s.cuePanelOpen ? " active" : ""}`}
          {...tip(s.cuePanelOpen ? "큐 설정 닫기" : "큐 설정 열기")}
          onClick={() => ctl.toggleCuePanel()}
        >
          <Glyph g={G.settings} />
        </button>
      </div>
      <div className="list" ref={listRef}>
        {s.items.map((item, i) => (
          <Row key={item.id} item={item} index={i} s={s} dragging={drag?.id === item.id} onDragStart={start} />
        ))}
        {s.items.length === 0 && (
          <div className="empty">
            <div className="title">재생 목록이 비어 있습니다</div>
            <div className="sub">파일을 추가하거나, 저장해 둔 재생 목록을 불러오세요</div>
          </div>
        )}
        {drag && drag.slot !== dragFrom && drag.slot !== dragFrom + 1 && (
          <div className="drop-line" style={{ top: drag.lineY }} />
        )}
        {s.dropActive && <div className="drop-overlay" />}
      </div>
      {naming && <PlaylistNameModal onClose={() => setNaming(false)} />}
    </div>
  );
}

type Drag = { id: string; slot: number; lineY: number };

/** Pointer-driven row reorder (HTML5 drag events are taken by Tauri's file drop). */
function useRowDrag(listRef: React.RefObject<HTMLDivElement | null>) {
  const [drag, setDrag] = useState<Drag | null>(null);

  const start = (e: React.PointerEvent, id: string) => {
    const list = listRef.current;
    if (e.button !== 0 || !list) return;
    const startY = e.clientY;
    let lastY = startY;
    let active = false;
    let slot = -1;
    let scrollTimer: number | undefined;

    const compute = () => {
      const rows = Array.from(list.querySelectorAll<HTMLElement>(".row"));
      if (rows.length === 0) return;
      const rects = rows.map((r) => r.getBoundingClientRect());
      let s = rects.findIndex((r) => lastY < r.top + r.height / 2);
      if (s < 0) s = rects.length;
      const edge = s < rects.length ? rects[s].top : rects[rects.length - 1].bottom;
      slot = s;
      setDrag({ id, slot: s, lineY: edge - list.getBoundingClientRect().top + list.scrollTop });
    };

    const autoScroll = () => {
      const r = list.getBoundingClientRect();
      const zone = 36;
      const d =
        lastY < r.top + zone ? -Math.ceil((r.top + zone - lastY) / 3) : lastY > r.bottom - zone ? Math.ceil((lastY - r.bottom + zone) / 3) : 0;
      if (d !== 0) {
        list.scrollTop += d;
        compute();
      }
    };

    const move = (ev: PointerEvent) => {
      lastY = ev.clientY;
      if (!active) {
        if (Math.abs(lastY - startY) < 5) return;
        active = true;
        document.body.classList.add("reordering");
        scrollTimer = window.setInterval(autoScroll, 16);
      }
      compute();
    };

    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", esc, true);
      clearInterval(scrollTimer);
      document.body.classList.remove("reordering");
      if (active && commit && slot >= 0) ctl.moveTo(id, slot);
      setDrag(null);
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !active) return;
      ev.stopPropagation();
      ev.preventDefault();
      finish(false);
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", esc, true);
  };

  return { drag, start };
}

function Row({
  item,
  index,
  s,
  dragging,
  onDragStart,
}: {
  item: PlaylistItem;
  index: number;
  s: State;
  dragging: boolean;
  onDragStart: (e: React.PointerEvent, id: string) => void;
}) {
  const playing = s.cueActive && s.currentId === item.id;
  const badge = endActionBadge(item);
  return (
    <div
      className={`row${s.selectedId === item.id ? " selected" : ""}${playing ? " playing" : ""}${dragging ? " dragging" : ""}`}
      onPointerDown={(e) => {
        ctl.select(item.id);
        onDragStart(e, item.id);
      }}
      onDoubleClick={() => void ctl.playAt(index)}
    >
      <div className="play-bg" />
      <div className="accent-bar" />
      <span className="row-num">{pad2(index + 1)}</span>
      <span className="type-chip">{item.sourceType}</span>
      <span className="row-name" {...tip(item.filePath)}>
        {item.displayName}
      </span>
      <span className="row-badges">
        {hasTrim(item) && (
          <span className="badge" {...tip(trimText(item))}>
            구간
          </span>
        )}
        {hasFade(item) && (
          <span className="badge" {...tip(fadeSummary(item))}>
            페이드
          </span>
        )}
        {hasCueVolume(item) && (
          <span className="badge" {...tip(`이 큐 볼륨 ${item.volume}%`)}>
            {item.volume}%
          </span>
        )}
        {badge && (
          <span className="badge" {...tip(endActionTooltip(item))}>
            {badge}
          </span>
        )}
        {item.scheduledAt !== null && (
          <span className={`badge schedule${ctl.isImminent(item) ? " imminent" : ""}`} {...tip(ctl.scheduleTooltip(item))}>
            <Glyph g={G.clock} />
            <span className="value">{ctl.countdown(item)}</span>
          </span>
        )}
      </span>
      <span className="row-duration" {...tip(playLengthText(item))}>
        {listDurationText(item)}
      </span>
    </div>
  );
}

// ---- Cue settings panel ----------------------------------------------------

function CuePanel({ s }: { s: State }) {
  const item = ctl.selected;
  const index = item ? s.items.indexOf(item) : -1;
  const active = ctl.isSelectedCueActive;
  const endOption = END_ACTION_OPTIONS.find((o) => o.value === item?.endAction);
  const looping = item?.endAction === "loop";

  return (
    <div className="panel cue-panel">
      <div className="panel-header" style={{ minHeight: 57 }}>
        <span className="panel-title">큐 설정</span>
        <span className="spacer" />
        <button className="icon-btn" style={{ width: 30, height: 30 }} {...tip("큐 설정 닫기")} onClick={() => ctl.toggleCuePanel()}>
          <Glyph g={G.close} size={10} color="var(--muted)" />
        </button>
      </div>

      {!item ? (
        <div className="cue-empty">재생 목록에서 큐를 선택하세요</div>
      ) : (
        <div className="cue-scroll">
          <div className="cue-identity">
            <span className="num-chip">{pad2(index + 1)}</span>
            <span className="cue-name" {...tip(item.filePath)}>
              {item.displayName}
            </span>
          </div>
          <div className="field-label" style={{ marginTop: 5 }}>
            {playLengthText(item)}
          </div>

          {active && <div className="active-note">재생 중인 큐입니다. 시작 지점과 반복 설정은 다음 재생부터 적용됩니다.</div>}
          {s.cueEditMessage && (
            <div className="error" style={{ marginTop: 10 }}>
              {s.cueEditMessage}
            </div>
          )}

          <div className="section-row">
            <span className="section-label">재생 구간</span>
            {hasTrim(item) && (
              <button className="link-btn" {...tip("시작·종료 지점 지우기")} onClick={() => ctl.clearTrim()}>
                구간 초기화
              </button>
            )}
          </div>
          <div className="grid-trim">
            <span className="field-label">시작</span>
            <CommitInput
              value={item.inPointMs > 0 ? formatCue(item.inPointMs) : ""}
              placeholder="처음부터"
              tip="예: 1:30 · 90 · 비우면 처음부터"
              onCommit={(t) => ctl.commitInPoint(t)}
            />
            <button
              className="mini-btn"
              disabled={!active}
              {...tip("지금 위치를 시작 지점으로", "I")}
              onClick={() => ctl.markCurrentCue(true)}
            >
              현재 위치
            </button>
            <span className="field-label">종료</span>
            <CommitInput
              value={item.outPointMs !== null ? formatCue(item.outPointMs) : ""}
              placeholder="끝까지"
              tip="예: 3:20 · 200 · 비우면 끝까지"
              onCommit={(t) => ctl.commitOutPoint(t)}
            />
            <button
              className="mini-btn"
              disabled={!active}
              {...tip("지금 위치를 종료 지점으로", "O")}
              onClick={() => ctl.markCurrentCue(false)}
            >
              현재 위치
            </button>
          </div>

          <div className="section-label section-title">볼륨</div>
          <div className="cue-volume">
            <div className="cue-volume-slider">
              <Slider
                small
                value={item.volume}
                max={100}
                onChange={(v) => ctl.setCueVolume(v)}
                tip="이 큐만의 상대 볼륨 · 아래 마스터 볼륨에 곱해집니다"
              />
            </div>
            <span className="cue-volume-value">{item.volume}</span>
          </div>

          <div className="section-label section-title">페이드 (소리)</div>
          <div className="grid-fade">
            <span className="field-label">인</span>
            <CommitInput
              value={item.fadeInMs > 0 ? formatSeconds(item.fadeInMs) : ""}
              placeholder="없음"
              tip="시작할 때 소리가 커지는 시간"
              onCommit={(t) => ctl.commitFade(t, "in")}
            />
            <span className="field-label unit">초</span>
            <span />
            <span className="field-label">아웃</span>
            <CommitInput
              value={item.fadeOutMs > 0 ? formatSeconds(item.fadeOutMs) : ""}
              placeholder="없음"
              disabled={looping}
              tip={looping ? "반복 재생에는 쓰지 않음" : "끝날 때 소리가 작아지는 시간"}
              onCommit={(t) => ctl.commitFade(t, "out")}
            />
            <span className="field-label unit">초</span>
          </div>
          <div className="hint" style={{ marginTop: 6 }}>
            {looping
              ? "반복 재생 중에는 페이드 아웃을 쓰지 않습니다. 끝낼 때는 페이드 정지를 쓰세요."
              : "영상 화면은 그대로 두고 소리만 조절합니다."}
          </div>

          <div className="section-label section-title">끝나면</div>
          <Dropdown
            width="100%"
            height={32}
            options={END_ACTION_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            value={item.endAction}
            onChange={(v) => ctl.setEndAction(v)}
            tip="이 큐가 끝난 뒤 동작"
          />
          <div className="hint" style={{ marginTop: 6 }}>
            {endOption?.description}
          </div>

          <div className="section-label section-title">예약 재생</div>
          {item.scheduledAt !== null ? (
            <div className="schedule-box">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="when">{ctl.scheduleTooltip(item)}</div>
                <div className="left">
                  <span className="field-label">남은 시간</span>
                  <span className="value">{ctl.countdown(item)}</span>
                </div>
              </div>
              <button className="mini-btn" {...tip("이 큐의 예약 지우기")} onClick={() => ctl.cancelSchedule()}>
                예약 취소
              </button>
            </div>
          ) : (
            <div>
              <div className="segment">
                <button className={s.scheduleDelayMode ? "on" : ""} {...tip("지금부터 정한 시간 뒤에 재생")} onClick={() => ctl.setScheduleDelayMode(true)}>
                  시간 후
                </button>
                <button className={!s.scheduleDelayMode ? "on" : ""} {...tip("정한 시각에 재생")} onClick={() => ctl.setScheduleDelayMode(false)}>
                  시각 지정
                </button>
              </div>
              <div className="schedule-input">
                {s.scheduleDelayMode ? (
                  <TextInput
                    value={s.scheduleDelayText}
                    placeholder="분"
                    tip="몇 분 뒤에 재생할지"
                    onChange={(v) => ctl.setScheduleDelayText(v)}
                    onEnter={() => ctl.scheduleSelected()}
                  />
                ) : (
                  <TextInput
                    value={s.scheduleClockText}
                    placeholder="19:30"
                    tip="재생할 시각"
                    onChange={(v) => ctl.setScheduleClockText(v)}
                    onEnter={() => ctl.scheduleSelected()}
                  />
                )}
                <button className="mini-btn accent" {...tip("이 큐 예약", "Enter")} onClick={() => ctl.scheduleSelected()}>
                  예약
                </button>
              </div>
              <div className="hint" style={{ marginTop: 6 }}>
                {s.scheduleDelayMode
                  ? "분 단위 · 예: 10 (10분), 2:30 (2분 30초)"
                  : "24시간제 · 예: 19:30, 19:30:15 · 지난 시각은 내일로 예약"}
              </div>
              {s.scheduleError && (
                <div className="error" style={{ marginTop: 6 }}>
                  {s.scheduleError}
                </div>
              )}
            </div>
          )}
          <div className="hint" style={{ marginTop: 8 }}>
            예약 시각이 되면 재생 중인 큐를 끊고 이 큐를 재생합니다. 예약이 남아 있는 동안 PC가 절전 모드로 들어가지 않습니다.
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Transport deck --------------------------------------------------------

/** Shows the current state: "일시정지" while playing, "계속" (highlighted) while paused. */
function PauseButton({ s }: { s: State }) {
  const paused = s.cueActive && !s.playing && !s.holding;
  const usable = s.cueActive && !s.holding;
  return (
    <button
      className={`transport-btn pause-btn${paused ? " paused" : ""}`}
      disabled={!usable}
      {...tip(paused ? "멈춘 곳부터 이어서 재생" : "일시정지", "Space")}
      onClick={() => ctl.pause()}
    >
      <Glyph g={paused ? G.play : G.pause} />
      {paused ? "계속" : "일시정지"}
    </button>
  );
}

/** Fade stop with its duration folded in: the body fades, the ▾ part picks the time. */
function FadeStopButton({ s }: { s: State }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const label = FADE_STOP_OPTIONS.find((o) => o.ms === s.fadeStopMs)?.label ?? `${s.fadeStopMs / 1000}초`;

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

  return (
    <div className={`split-btn dropdown${open ? " open" : ""}${s.fadingOut ? " fading" : ""}`} ref={ref}>
      <button
        className="split-main"
        {...tip(s.fadingOut ? "한 번 더 누르면 바로 정지" : `소리를 ${label} 동안 줄이며 정지`, "F")}
        onClick={() => ctl.fadeStop()}
      >
        <Glyph g={G.volume} />
        페이드 정지
        <span className="split-value">{label}</span>
      </button>
      <button className="split-toggle" {...tip("페이드 정지 시간 바꾸기")} onClick={() => setOpen(!open)}>
        <svg width="10" height="6" viewBox="0 0 10 6" fill="none">
          <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="dropdown-menu up split-menu">
          <div className="split-menu-title">페이드 정지 시간</div>
          {FADE_STOP_OPTIONS.map((o) => (
            <button
              key={o.ms}
              className={`dropdown-item${o.ms === s.fadeStopMs ? " selected" : ""}`}
              onClick={() => {
                setOpen(false);
                ctl.setFadeStopMs(o.ms);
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

const SOON_MS = 10_000;

function cueEnd(cur: PlaylistItem | null, durationMs: number) {
  return cur?.outPointMs != null && (durationMs <= 0 || cur.outPointMs < durationMs) ? cur.outPointMs : durationMs;
}

/** What is on air and how long it has left: the one thing an operator glances at most. */
function NowPlaying({ s }: { s: State }) {
  const cur = s.cueActive ? ctl.current : null;
  if (!cur) {
    return (
      <div className="now-row idle">
        <span className="now-dot" />
        <span className="now-idle">대기 중</span>
      </div>
    );
  }

  const index = s.items.indexOf(cur);
  const action = resolveEndAction(cur, s.autoAdvance);
  const after =
    action === "loop"
      ? "반복 재생"
      : action === "hold"
        ? "끝나면 마지막 장면에서 멈춤"
        : action === "stop"
          ? "끝나면 정지"
          : index + 1 < s.items.length
            ? `끝나면 ${pad2(index + 2)}번 재생`
            : "끝나면 목록 끝";
  const [state, label] = s.holding
    ? ["hold", "멈춤"]
    : s.fadingOut
      ? ["fading", "페이드 정지 중"]
      : s.playing
        ? ["playing", "재생 중"]
        : ["paused", "일시정지"];

  const end = cueEnd(cur, s.durationMs);
  const left = Math.max(0, end - s.positionMs);
  const soon = end > 0 && s.playing && action !== "loop" && left <= SOON_MS;

  return (
    <div className="now-row">
      <span className={`now-dot ${state}`} />
      <span className="num-chip">{pad2(index + 1)}</span>
      <span className="now-name" {...tip(cur.filePath)}>
        {cur.displayName}
      </span>
      <span className="now-meta">
        {label} · {after}
      </span>
      <span className="spacer" />
      <span className="now-left-label">남은 시간</span>
      <span className={`now-left${soon ? " soon" : ""}`}>{end > 0 ? `-${formatTime(left)}` : "--:--"}</span>
    </div>
  );
}

function Transport({ s }: { s: State }) {
  const cur = s.cueActive ? ctl.current : null;
  const end = cueEnd(cur, s.durationMs);
  const timeText = s.showRemaining
    ? `-${formatTime(Math.max(0, end - s.positionMs))} / ${formatTime(end)}`
    : `${formatTime(s.positionMs)} / ${formatTime(end)}`;
  const markers = cur ? [cur.inPointMs > 0 ? cur.inPointMs : -1, cur.outPointMs ?? -1] : [];

  return (
    <div className="transport">
      <NowPlaying s={s} />
      <div className="seek-row">
        <Slider
          value={s.cueActive ? s.positionMs : 0}
          max={s.cueActive ? s.durationMs : 0}
          markers={markers}
          onStart={() => ctl.beginScrub()}
          onChange={(v) => ctl.previewScrub(v)}
          onEnd={(v) => ctl.endScrub(v)}
          onCancel={() => ctl.cancelScrub()}
          tip="끌어서 재생 위치 이동"
          tipKey="← →"
        />
        <button className="time-chip" {...tip(s.showRemaining ? "경과 시간으로 보기" : "남은 시간으로 보기")} onClick={() => ctl.toggleTimeDisplay()}>
          {timeText}
        </button>
      </div>
      <div className="controls">
        <button className="transport-btn" {...tip("이전 큐 재생", "Shift ←")} onClick={() => ctl.previous()}>
          <Glyph g={G.previous} />
          이전
        </button>
        <button className="play-btn" {...tip("선택한 큐 재생", "Enter")} onClick={() => ctl.play()}>
          <Glyph g={G.play} />
          재생
        </button>
        <PauseButton s={s} />
        <button className="transport-btn" {...tip("바로 정지")} onClick={() => ctl.stop()}>
          <Glyph g={G.stop} />
          정지
        </button>
        <FadeStopButton s={s} />
        <button className="transport-btn" {...tip("다음 큐 재생", "Shift →")} onClick={() => ctl.next()}>
          <Glyph g={G.next} />
          다음
        </button>

        <div className="volume-box">
          <button className="icon-btn" {...tip(s.muted ? "음소거 해제" : "음소거")} onClick={() => ctl.toggleMute()}>
            <Glyph g={s.muted ? G.mute : G.volume} />
          </button>
          <Slider small width={110} value={s.volume} max={100} onChange={(v) => ctl.setVolume(v)} tip="마스터 음량 · 큐별 볼륨에 곱해집니다" />
          <span className="volume-value">{s.volume}</span>
        </div>
      </div>
    </div>
  );
}
