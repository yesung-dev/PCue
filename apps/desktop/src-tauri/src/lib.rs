mod displays;
mod keep_awake;

use keep_awake::KeepAwake;
use pcue_engine::{EngineCommand, EngineConfig, EventSink, MpvEngine};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

struct AppState {
    engine: EngineSlot,
    keep_awake: KeepAwake,
}

/// Async commands clone the engine out so no lock is held across an await.
struct EngineSlot(Mutex<Option<Arc<MpvEngine>>>);

impl EngineSlot {
    fn get(&self) -> Option<Arc<MpvEngine>> {
        self.0.lock().ok().and_then(|g| g.clone())
    }

    fn set(&self, engine: Arc<MpvEngine>) {
        if let Ok(mut g) = self.0.lock() {
            *g = Some(engine);
        }
    }
}

const MEDIA_EXTENSIONS: &[&str] = &[
    "mp3", "wav", "flac", "m4a", "aac", "ogg", "wma", "mp4", "mkv", "mov", "avi", "wmv", "webm",
    "m4v",
];

fn log_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("PCue").join("logs"));
    #[cfg(target_os = "macos")]
    let base = std::env::var_os("HOME").map(|p| PathBuf::from(p).join("Library/Logs/PCue"));
    #[cfg(all(unix, not(target_os = "macos")))]
    let base = std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".local/state/PCue/logs"));
    let dir = base?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

fn mpv_file_name() -> &'static str {
    if cfg!(windows) {
        "mpv.exe"
    } else {
        "mpv"
    }
}

fn resolve_mpv(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(p) = std::env::var_os("PCUE_MPV").map(PathBuf::from) {
        if p.is_file() {
            return Ok(p);
        }
    }
    let name = mpv_file_name();
    let mut candidates = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("sidecars").join(name));
    }
    if cfg!(debug_assertions) {
        candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("sidecars").join(name));
    }
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path).map(|d| d.join(name)));
    }
    candidates.into_iter().find(|p| p.is_file()).ok_or_else(|| {
        "mpv를 찾지 못했습니다. apps/desktop/scripts/fetch-mpv.ps1을 실행해 sidecars에 넣어 주세요."
            .to_string()
    })
}

#[tauri::command]
async fn engine_start(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if state.engine.get().is_some() {
        return Ok(());
    }
    let mpv_path = resolve_mpv(&app)?;
    let emitter = app.clone();
    let sink: EventSink = Arc::new(move |ev| {
        let _ = emitter.emit("engine-event", ev);
    });
    let config = EngineConfig {
        mpv_path,
        log_file: log_dir().map(|d| d.join("mpv.log")),
    };
    let engine = MpvEngine::start(config, sink).await?;
    state.engine.set(engine);
    Ok(())
}

#[tauri::command]
async fn engine_command(state: State<'_, AppState>, cmd: EngineCommand) -> Result<(), String> {
    let engine = state
        .engine
        .get()
        .ok_or_else(|| "재생 엔진이 준비되지 않았습니다".to_string())?;
    engine.apply(cmd).await
}

#[tauri::command]
async fn engine_restart(state: State<'_, AppState>) -> Result<(), String> {
    if let Some(engine) = state.engine.get() {
        engine.restart().await;
    }
    Ok(())
}

#[tauri::command]
fn list_displays(app: AppHandle) -> Result<Vec<displays::DisplayDto>, String> {
    displays::list_displays(&app)
}

#[tauri::command]
fn set_keep_awake(state: State<'_, AppState>, active: bool) {
    state.keep_awake.set(active);
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    Path::new(&path).is_file()
}

/// Folders expand to their (non-recursive) media files; unsupported files are dropped.
#[tauri::command]
fn expand_media_paths(paths: Vec<String>) -> Vec<String> {
    let is_media = |p: &Path| {
        p.extension()
            .and_then(|e| e.to_str())
            .map(|e| MEDIA_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
            .unwrap_or(false)
    };
    let mut out = Vec::new();
    for raw in paths {
        let path = PathBuf::from(&raw);
        if path.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&path) {
                let mut files: Vec<PathBuf> = entries
                    .filter_map(|e| e.ok().map(|e| e.path()))
                    .filter(|p| p.is_file() && is_media(p))
                    .collect();
                files.sort();
                out.extend(files.into_iter().map(|p| p.to_string_lossy().into_owned()));
            }
        } else if path.is_file() && is_media(&path) {
            out.push(raw);
        }
    }
    out
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(AppState {
            engine: EngineSlot(Mutex::new(None)),
            keep_awake: KeepAwake::new(),
        })
        .invoke_handler(tauri::generate_handler![
            engine_start,
            engine_command,
            engine_restart,
            list_displays,
            set_keep_awake,
            file_exists,
            expand_media_paths,
        ])
        .build(tauri::generate_context!())
        .expect("error while building PCue");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            let state = handle.state::<AppState>();
            state.keep_awake.set(false);
            if let Some(engine) = state.engine.get() {
                tauri::async_runtime::block_on(engine.shutdown());
            }
        }
    });
}
