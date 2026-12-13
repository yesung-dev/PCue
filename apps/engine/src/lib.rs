//! mpv sidecar for PCue.
//!
//! Owns the mpv process, keeps one JSON IPC connection open (named pipe on Windows,
//! Unix socket elsewhere), and turns mpv property changes into [`EngineEvent`]s.
//! If mpv dies or stops answering, the engine respawns it and re-applies gain and
//! output placement; the control UI keeps running either way.
//!
//! Gain only ever goes through mpv's `volume` property. The UI never touches OS mixers.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{Mutex as AsyncMutex, Notify};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EngineCommand {
    Load {
        path: String,
        start_ms: u64,
        end_ms: Option<u64>,
        video: bool,
        #[serde(rename = "loop")]
        looped: bool,
    },
    Play,
    Pause,
    Stop,
    Seek {
        position_ms: u64,
    },
    SetEnd {
        end_ms: Option<u64>,
    },
    SetLoop {
        looped: bool,
    },
    SetGain {
        gain: f64,
    },
    SetOutput {
        bounds: Option<Rect>,
    },
    SetVideo {
        visible: bool,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EngineEvent {
    Ready { pid: u32, restarted: bool },
    Time { position_ms: u64 },
    Duration { duration_ms: u64 },
    Paused { paused: bool },
    Eof,
    LoadFailed { message: String },
    Crash { message: String },
}

pub type EventSink = Arc<dyn Fn(EngineEvent) + Send + Sync>;

pub struct EngineConfig {
    pub mpv_path: PathBuf,
    pub log_file: Option<PathBuf>,
}

type Reader = Box<dyn AsyncRead + Send + Unpin>;
type Writer = Box<dyn AsyncWrite + Send + Unpin>;
type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

struct Session {
    writer: Writer,
    kill: Arc<Notify>,
}

#[derive(Default, Clone, Copy)]
struct Range {
    start_ms: u64,
    end_ms: Option<u64>,
    looped: bool,
}

#[derive(Default)]
struct Applied {
    gain: Option<f64>,
    output: Option<Rect>,
    video: bool,
    range: Range,
    file_duration_ms: u64,
}

const WATCHDOG_INTERVAL: Duration = Duration::from_secs(2);
const WATCHDOG_TIMEOUT_MS: u64 = 7_000;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const RESTART_ATTEMPTS: u32 = 5;

const BASE_ARGS: &[&str] = &[
    "--config=no",
    "--load-scripts=no",
    "--ytdl=no",
    "--idle=yes",
    "--keep-open=yes",
    "--keep-open-pause=yes",
    "--force-window=no",
    "--vid=no",
    "--audio-display=no",
    "--osc=no",
    "--osd-level=0",
    "--input-default-bindings=no",
    "--input-vo-keyboard=no",
    "--input-cursor=no",
    "--cursor-autohide=always",
    "--background=color",
    "--background-color=#000000",
    // Output window mirrors the legacy WPF OutputWindow: borderless, sized to the
    // monitor, always on top, not in the taskbar, never steals focus from the console.
    "--border=no",
    "--title-bar=no",
    "--ontop=yes",
    "--show-in-taskbar=no",
    "--taskbar-progress=no",
    "--focus-on=never",
    "--snap-window=no",
    "--native-fs=no",
    "--auto-window-resize=no",
    "--keepaspect-window=no",
    "--title=PCue 출력",
    "--volume=80",
    "--volume-max=100",
    "--hr-seek=yes",
    "--no-terminal",
    "--msg-level=all=warn",
];

pub struct MpvEngine {
    config: EngineConfig,
    sink: EventSink,
    session: AsyncMutex<Option<Session>>,
    applied: Mutex<Applied>,
    generation: AtomicU64,
    closing: AtomicBool,
    /// Set from `loadfile` until mpv's `playback-restart`, so the outgoing file's
    /// last time-pos / eof never reaches the UI as if it belonged to the new cue.
    loading: AtomicBool,
    epoch: Instant,
    last_rx_ms: AtomicU64,
    #[cfg(windows)]
    job: Option<job::Job>,
}

impl MpvEngine {
    pub async fn start(config: EngineConfig, sink: EventSink) -> Result<Arc<Self>, String> {
        let engine = Arc::new(Self {
            config,
            sink,
            session: AsyncMutex::new(None),
            applied: Mutex::new(Applied::default()),
            generation: AtomicU64::new(0),
            closing: AtomicBool::new(false),
            loading: AtomicBool::new(false),
            epoch: Instant::now(),
            last_rx_ms: AtomicU64::new(0),
            #[cfg(windows)]
            job: job::Job::new(),
        });
        engine.spawn_session(false).await?;
        engine.clone().spawn_watchdog();
        Ok(engine)
    }

    /// Kills the current mpv; the monitor respawns it.
    pub async fn restart(&self) {
        if let Some(s) = self.session.lock().await.as_ref() {
            s.kill.notify_one();
        }
    }

    pub async fn shutdown(&self) {
        self.closing.store(true, Ordering::SeqCst);
        let _ = self.send(json!(["quit"])).await;
        if let Some(s) = self.session.lock().await.take() {
            tokio::time::sleep(Duration::from_millis(150)).await;
            s.kill.notify_one();
        }
    }

    pub async fn apply(&self, cmd: EngineCommand) -> Result<(), String> {
        match cmd {
            EngineCommand::Load {
                path,
                start_ms,
                end_ms,
                video,
                looped,
            } => {
                self.set("start", seconds_or_none((start_ms > 0).then_some(start_ms)))
                    .await?;
                {
                    let mut a = self.lock_applied();
                    a.range = Range {
                        start_ms,
                        end_ms,
                        looped,
                    };
                    a.file_duration_ms = 0;
                    a.video = video;
                }
                self.apply_range().await?;
                self.apply_video().await?;
                // Unpause only after replacing: unpausing a file held at EOF would re-fire eof.
                self.loading.store(true, Ordering::SeqCst);
                self.send(json!(["loadfile", path, "replace"])).await?;
                self.set("pause", json!(false)).await
            }
            EngineCommand::Play => self.set("pause", json!(false)).await,
            EngineCommand::Pause => self.set("pause", json!(true)).await,
            EngineCommand::Stop => {
                self.loading.store(false, Ordering::SeqCst);
                self.send(json!(["stop"])).await
            }
            EngineCommand::Seek { position_ms } => {
                self.send(json!(["seek", ms_to_secs(position_ms), "absolute+exact"]))
                    .await
            }
            EngineCommand::SetEnd { end_ms } => {
                self.lock_applied().range.end_ms = end_ms;
                self.apply_range().await
            }
            EngineCommand::SetLoop { looped } => {
                self.lock_applied().range.looped = looped;
                self.apply_range().await
            }
            EngineCommand::SetGain { gain } => {
                let gain = gain.clamp(0.0, 100.0);
                self.lock_applied().gain = Some(gain);
                self.set("volume", json!(gain)).await
            }
            EngineCommand::SetOutput { bounds } => {
                self.lock_applied().output = bounds;
                self.apply_output().await?;
                self.apply_video().await
            }
            EngineCommand::SetVideo { visible } => {
                self.lock_applied().video = visible;
                self.apply_video().await
            }
        }
    }

    fn lock_applied(&self) -> std::sync::MutexGuard<'_, Applied> {
        self.applied.lock().unwrap_or_else(|e| e.into_inner())
    }

    async fn apply_output(&self) -> Result<(), String> {
        let output = self.lock_applied().output;
        match output {
            #[cfg(windows)]
            Some(r) => {
                let screen = screen_index(r).map_or(json!("default"), |i| json!(i));
                self.set("fullscreen", json!(false)).await?;
                self.set("screen", screen.clone()).await?;
                self.set("fs-screen", screen).await?;
                self.set("window-minimized", json!(false)).await?;
                self.set("force-window", json!("yes")).await?;
                self.set("fullscreen", json!(true)).await
            }
            #[cfg(not(windows))]
            Some(r) => {
                self.set("fullscreen", json!(false)).await?;
                self.set("geometry", json!(geometry(r))).await?;
                self.set("force-window", json!("yes")).await?;
                self.set("fullscreen", json!(true)).await
            }
            None => {
                self.set("fullscreen", json!(false)).await?;
                self.set("force-window", json!("no")).await
            }
        }
    }

    /// `loop-file` always restarts at 0:00 and ignores `start`, so trimmed loops use A-B loop.
    /// An unset B never loops, so a start-only loop gets B just before the file end once
    /// the duration is known (until then it would simply end at EOF).
    async fn apply_range(&self) -> Result<(), String> {
        let (r, duration) = {
            let a = self.lock_applied();
            (a.range, a.file_duration_ms)
        };
        let trimmed = r.start_ms > 0 || r.end_ms.is_some();
        let loop_end = r
            .end_ms
            .or_else(|| (duration > r.start_ms + 500).then(|| duration - 40));
        let (end, a, b, loop_file) = match (r.looped, trimmed) {
            (false, _) => (seconds_or_none(r.end_ms), json!("no"), json!("no"), "no"),
            (true, false) => (json!("none"), json!("no"), json!("no"), "inf"),
            (true, true) => (
                json!("none"),
                json!(ms_to_secs(r.start_ms)),
                seconds_or_no(loop_end),
                "no",
            ),
        };
        self.set("end", end).await?;
        self.set("ab-loop-a", a).await?;
        self.set("ab-loop-b", b).await?;
        self.set("loop-file", json!(loop_file)).await
    }

    /// Video frames are shown only while an output display is set.
    async fn apply_video(&self) -> Result<(), String> {
        let visible = {
            let a = self.lock_applied();
            a.video && a.output.is_some()
        };
        self.set("vid", json!(if visible { "auto" } else { "no" }))
            .await
    }

    async fn reapply(&self) {
        let gain = self.lock_applied().gain;
        if let Some(g) = gain {
            let _ = self.set("volume", json!(g)).await;
        }
        let _ = self.apply_output().await;
        let _ = self.apply_video().await;
    }

    async fn set(&self, name: &str, value: Value) -> Result<(), String> {
        self.send(json!(["set_property", name, value])).await
    }

    async fn send(&self, args: Value) -> Result<(), String> {
        let mut line = json!({ "command": args }).to_string();
        line.push('\n');
        let mut guard = self.session.lock().await;
        let s = guard
            .as_mut()
            .ok_or_else(|| "재생 엔진이 준비되지 않았습니다".to_string())?;
        s.writer
            .write_all(line.as_bytes())
            .await
            .map_err(|e| format!("재생 엔진 통신 실패: {e}"))?;
        s.writer
            .flush()
            .await
            .map_err(|e| format!("재생 엔진 통신 실패: {e}"))
    }

    fn emit(&self, ev: EngineEvent) {
        (self.sink)(ev);
    }

    fn touch(&self) {
        self.last_rx_ms
            .store(self.epoch.elapsed().as_millis() as u64, Ordering::SeqCst);
    }

    fn ms_since_rx(&self) -> u64 {
        let now = self.epoch.elapsed().as_millis() as u64;
        now.saturating_sub(self.last_rx_ms.load(Ordering::SeqCst))
    }

    /// Boxed so the respawn path (monitor → on_session_lost → spawn_session) has a finite type.
    fn spawn_session(self: &Arc<Self>, restarted: bool) -> BoxFuture<'_, Result<(), String>> {
        Box::pin(self.spawn_session_inner(restarted))
    }

    async fn spawn_session_inner(self: &Arc<Self>, restarted: bool) -> Result<(), String> {
        let gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let ipc = ipc_path(gen);

        let mut cmd = Command::new(&self.config.mpv_path);
        cmd.args(BASE_ARGS)
            .arg(format!("--input-ipc-server={ipc}"))
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true);
        if let Some(log) = &self.config.log_file {
            cmd.arg(format!("--log-file={}", log.display()));
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("mpv 실행 실패 ({}): {e}", self.config.mpv_path.display()))?;

        #[cfg(windows)]
        if let (Some(job), Some(handle)) = (&self.job, child.raw_handle()) {
            job.assign(handle);
        }
        let pid = child.id().unwrap_or(0);
        self.loading.store(false, Ordering::SeqCst);

        let deadline = Instant::now() + CONNECT_TIMEOUT;
        let (reader, writer) = loop {
            match connect(&ipc).await {
                Ok(pair) => break pair,
                Err(e) => {
                    if let Ok(Some(status)) = child.try_wait() {
                        return Err(format!("mpv가 시작 직후 종료되었습니다 ({status})"));
                    }
                    if Instant::now() >= deadline {
                        let _ = child.start_kill();
                        return Err(format!("mpv IPC 연결 실패: {e}"));
                    }
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            }
        };

        let kill = Arc::new(Notify::new());
        self.touch();
        *self.session.lock().await = Some(Session {
            writer,
            kill: kill.clone(),
        });
        tokio::spawn(read_loop(self.clone(), reader));
        tokio::spawn(monitor(self.clone(), gen, child, kill));

        for (id, name) in [(1, "time-pos"), (2, "duration"), (3, "pause"), (4, "eof-reached")] {
            self.send(json!(["observe_property", id, name])).await?;
        }
        self.reapply().await;
        self.emit(EngineEvent::Ready { pid, restarted });
        Ok(())
    }

    async fn on_session_lost(self: Arc<Self>, gen: u64, reason: String) {
        {
            let mut guard = self.session.lock().await;
            if self.generation.load(Ordering::SeqCst) != gen {
                return;
            }
            *guard = None;
        }
        self.emit(EngineEvent::Crash {
            message: reason.clone(),
        });

        for attempt in 1..=RESTART_ATTEMPTS {
            if self.closing.load(Ordering::SeqCst) {
                return;
            }
            match self.spawn_session(true).await {
                Ok(()) => return,
                Err(e) if attempt == RESTART_ATTEMPTS => {
                    self.emit(EngineEvent::Crash {
                        message: format!("재생 엔진을 다시 시작하지 못했습니다: {e}"),
                    });
                }
                Err(_) => tokio::time::sleep(Duration::from_millis(800)).await,
            }
        }
    }

    fn spawn_watchdog(self: Arc<Self>) {
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(WATCHDOG_INTERVAL);
            loop {
                tick.tick().await;
                if self.closing.load(Ordering::SeqCst) {
                    return;
                }
                let _ = self.send(json!(["get_property", "pid"])).await;
                if self.ms_since_rx() > WATCHDOG_TIMEOUT_MS {
                    if let Some(s) = self.session.lock().await.as_ref() {
                        s.kill.notify_one();
                    }
                    self.touch();
                }
            }
        });
    }
}

async fn read_loop(engine: Arc<MpvEngine>, reader: Reader) {
    let mut lines = BufReader::new(reader).lines();
    let mut last_emit: Option<(Instant, u64)> = None;

    while let Ok(Some(line)) = lines.next_line().await {
        engine.touch();
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        match v.get("event").and_then(Value::as_str) {
            Some("property-change") => {
                let data = v.get("data");
                match v.get("name").and_then(Value::as_str) {
                    Some("time-pos") => {
                        if engine.loading.load(Ordering::SeqCst) {
                            continue;
                        }
                        let Some(sec) = data.and_then(Value::as_f64) else {
                            continue;
                        };
                        let ms = (sec.max(0.0) * 1000.0) as u64;
                        let now = Instant::now();
                        // Throttle steady playback, but never drop a jump (seek).
                        let emit = match last_emit {
                            None => true,
                            Some((t, prev)) => {
                                now.duration_since(t) >= Duration::from_millis(33)
                                    || ms.abs_diff(prev) > 300
                            }
                        };
                        if emit {
                            last_emit = Some((now, ms));
                            engine.emit(EngineEvent::Time { position_ms: ms });
                        }
                    }
                    Some("duration") => {
                        let ms = (data.and_then(Value::as_f64).unwrap_or(0.0).max(0.0) * 1000.0) as u64;
                        let needs_loop_end = {
                            let mut a = engine.lock_applied();
                            a.file_duration_ms = ms;
                            ms > 0 && a.range.looped && a.range.start_ms > 0 && a.range.end_ms.is_none()
                        };
                        if needs_loop_end {
                            let e = engine.clone();
                            tokio::spawn(async move {
                                let _ = e.apply_range().await;
                            });
                        }
                        engine.emit(EngineEvent::Duration { duration_ms: ms });
                    }
                    Some("pause") => {
                        if let Some(paused) = data.and_then(Value::as_bool) {
                            engine.emit(EngineEvent::Paused { paused });
                        }
                    }
                    Some("eof-reached") => {
                        if data.and_then(Value::as_bool) == Some(true)
                            && !engine.loading.load(Ordering::SeqCst)
                        {
                            engine.emit(EngineEvent::Eof);
                        }
                    }
                    _ => {}
                }
            }
            Some("playback-restart") => {
                engine.loading.store(false, Ordering::SeqCst);
            }
            Some("end-file") => {
                if v.get("reason").and_then(Value::as_str) == Some("error") {
                    engine.loading.store(false, Ordering::SeqCst);
                    let message = v
                        .get("file_error")
                        .and_then(Value::as_str)
                        .unwrap_or("unknown")
                        .to_string();
                    engine.emit(EngineEvent::LoadFailed { message });
                }
            }
            _ => {}
        }
    }
}

async fn monitor(engine: Arc<MpvEngine>, gen: u64, mut child: Child, kill: Arc<Notify>) {
    let status = tokio::select! {
        s = child.wait() => s.ok(),
        _ = kill.notified() => {
            let _ = child.kill().await;
            child.wait().await.ok()
        }
    };
    if engine.closing.load(Ordering::SeqCst) {
        return;
    }
    let reason = match status {
        Some(s) => format!("재생 엔진이 종료되었습니다 ({s})"),
        None => "재생 엔진이 종료되었습니다".to_string(),
    };
    engine.on_session_lost(gen, reason).await;
}

fn ms_to_secs(ms: u64) -> f64 {
    ms as f64 / 1000.0
}

fn seconds_or_none(ms: Option<u64>) -> Value {
    match ms {
        Some(ms) => json!(format!("{:.3}", ms_to_secs(ms))),
        None => json!("none"),
    }
}

fn seconds_or_no(ms: Option<u64>) -> Value {
    ms.map_or(json!("no"), |ms| json!(ms_to_secs(ms)))
}

#[cfg(not(windows))]
fn geometry(r: Rect) -> String {
    format!("{}x{}+{}+{}", r.width, r.height, r.x, r.y)
}

/// mpv numbers screens in EnumDisplayMonitors order and, on Windows, ignores
/// `--fs-screen-name` and treats `--geometry` offsets as relative to the current
/// screen, so the target monitor is passed by index.
#[cfg(windows)]
fn screen_index(r: Rect) -> Option<usize> {
    use windows_sys::Win32::Foundation::{BOOL, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Gdi::{EnumDisplayMonitors, HDC, HMONITOR};

    unsafe extern "system" fn collect(_: HMONITOR, _: HDC, rc: *mut RECT, data: LPARAM) -> BOOL {
        (*(data as *mut Vec<RECT>)).push(*rc);
        1
    }

    let mut rects: Vec<RECT> = Vec::new();
    unsafe {
        EnumDisplayMonitors(
            std::ptr::null_mut(),
            std::ptr::null(),
            Some(collect),
            &mut rects as *mut Vec<RECT> as LPARAM,
        );
    }
    if let Some(i) = rects.iter().position(|m| m.left == r.x && m.top == r.y) {
        return Some(i);
    }
    let (cx, cy) = (r.x + r.width as i32 / 2, r.y + r.height as i32 / 2);
    rects
        .iter()
        .position(|m| cx >= m.left && cx < m.right && cy >= m.top && cy < m.bottom)
}

#[cfg(windows)]
fn ipc_path(gen: u64) -> String {
    format!(r"\\.\pipe\pcue-mpv-{}-{gen}", std::process::id())
}

#[cfg(not(windows))]
fn ipc_path(gen: u64) -> String {
    std::env::temp_dir()
        .join(format!("pcue-mpv-{}-{gen}.sock", std::process::id()))
        .to_string_lossy()
        .into_owned()
}

#[cfg(windows)]
async fn connect(path: &str) -> std::io::Result<(Reader, Writer)> {
    use tokio::net::windows::named_pipe::ClientOptions;
    let client = ClientOptions::new().open(path)?;
    let (r, w) = tokio::io::split(client);
    Ok((Box::new(r), Box::new(w)))
}

#[cfg(not(windows))]
async fn connect(path: &str) -> std::io::Result<(Reader, Writer)> {
    let stream = tokio::net::UnixStream::connect(path).await?;
    let (r, w) = stream.into_split();
    Ok((Box::new(r), Box::new(w)))
}

/// Ties mpv's lifetime to ours: if the control app dies, the OS closes the job and kills mpv.
#[cfg(windows)]
mod job {
    use std::os::windows::io::RawHandle;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    pub struct Job(HANDLE);

    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        pub fn new() -> Option<Self> {
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return None;
                }
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const core::ffi::c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                Some(Self(handle))
            }
        }

        pub fn assign(&self, process: RawHandle) {
            unsafe {
                AssignProcessToJobObject(self.0, process as HANDLE);
            }
        }
    }
}
