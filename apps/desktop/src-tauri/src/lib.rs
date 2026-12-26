mod displays;
mod keep_awake;
mod shell;

use keep_awake::KeepAwake;
use pcue_engine::{EngineCommand, EngineConfig, EventSink, MpvEngine};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

pub(crate) struct AppState {
    engine: EngineSlot,
    keep_awake: KeepAwake,
    opened: Mutex<Vec<String>>,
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

pub(crate) const MEDIA_EXTENSIONS: &[&str] = &[
    "mp3", "wav", "flac", "m4a", "aac", "ogg", "wma", "mp4", "mkv", "mov", "avi", "wmv", "webm",
    "m4v",
];

fn data_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("PCue"));
    #[cfg(target_os = "macos")]
    let base = std::env::var_os("HOME").map(|p| PathBuf::from(p).join("Library/Application Support/PCue"));
    #[cfg(all(unix, not(target_os = "macos")))]
    let base = std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".local/state/PCue"));
    let dir = base?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

fn log_dir() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let dir = std::env::var_os("HOME").map(|p| PathBuf::from(p).join("Library/Logs/PCue"))?;
    #[cfg(not(target_os = "macos"))]
    let dir = data_dir()?.join("logs");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

const SESSION_FILE: &str = "session.json";
const PLAYLISTS_DIR: &str = "playlists";
const LIBRARY_INDEX: &str = "index.json";

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryEntry {
    id: String,
    name: String,
    updated_at: u64,
    item_count: u32,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct LibraryIndex {
    version: u32,
    entries: Vec<LibraryEntry>,
}

fn playlists_dir() -> Result<PathBuf, String> {
    let dir = data_dir()
        .ok_or_else(|| "저장 폴더를 찾지 못했습니다".to_string())?
        .join(PLAYLISTS_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("재생 목록 폴더를 만들지 못했습니다: {e}"))?;
    Ok(dir)
}

fn read_library_index(dir: &Path) -> LibraryIndex {
    let path = dir.join(LIBRARY_INDEX);
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .filter(|i: &LibraryIndex| i.version == 1)
        .unwrap_or(LibraryIndex {
            version: 1,
            entries: Vec::new(),
        })
}

fn write_library_index(dir: &Path, index: &LibraryIndex) -> Result<(), String> {
    let path = dir.join(LIBRARY_INDEX);
    let tmp = dir.join("index.json.tmp");
    let data = serde_json::to_string_pretty(index).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, data).map_err(|e| format!("목록 저장 실패: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("목록 저장 실패: {e}"))
}

fn new_library_id() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("{ms:x}-{:04x}", (ms as u32).wrapping_mul(2654435761) as u16)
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

#[tauri::command]
fn load_session() -> Option<String> {
    std::fs::read_to_string(data_dir()?.join(SESSION_FILE)).ok()
}

/// Written to a temp file and renamed over the old one, so a crash mid-write never leaves a torn file.
#[tauri::command]
fn save_session(data: String) -> Result<(), String> {
    let dir = data_dir().ok_or("저장 폴더를 찾지 못했습니다")?;
    let tmp = dir.join(format!("{SESSION_FILE}.tmp"));
    std::fs::write(&tmp, data).map_err(|e| format!("설정 저장 실패: {e}"))?;
    std::fs::rename(&tmp, dir.join(SESSION_FILE)).map_err(|e| format!("설정 저장 실패: {e}"))
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("파일을 읽지 못했습니다: {e}"))
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    let path = PathBuf::from(&path);
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| format!("폴더를 만들지 못했습니다: {e}"))?;
        }
    }
    let tmp = path.with_extension(format!(
        "{}.tmp",
        path.extension().and_then(|e| e.to_str()).unwrap_or("pcue")
    ));
    std::fs::write(&tmp, contents).map_err(|e| format!("파일을 쓰지 못했습니다: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("파일을 쓰지 못했습니다: {e}"))
}

#[tauri::command]
fn list_library_playlists() -> Result<Vec<LibraryEntry>, String> {
    let dir = playlists_dir()?;
    let mut entries = read_library_index(&dir).entries;
    entries.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(entries)
}

#[tauri::command]
fn save_library_playlist(
    id: Option<String>,
    name: String,
    data: String,
    item_count: u32,
) -> Result<LibraryEntry, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("이름을 입력하세요".into());
    }
    let dir = playlists_dir()?;
    let mut index = read_library_index(&dir);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let entry = if let Some(id) = id.filter(|s| !s.is_empty()) {
        let Some(slot) = index.entries.iter_mut().find(|e| e.id == id) else {
            return Err("저장해 둔 재생 목록을 찾지 못했습니다".into());
        };
        slot.name = name;
        slot.updated_at = now;
        slot.item_count = item_count;
        let file = dir.join(format!("{id}.pcue"));
        std::fs::write(&file, &data).map_err(|e| format!("재생 목록 저장 실패: {e}"))?;
        slot.clone()
    } else {
        let id = new_library_id();
        let entry = LibraryEntry {
            id: id.clone(),
            name,
            updated_at: now,
            item_count,
        };
        std::fs::write(dir.join(format!("{id}.pcue")), &data)
            .map_err(|e| format!("재생 목록 저장 실패: {e}"))?;
        index.entries.push(entry.clone());
        entry
    };

    write_library_index(&dir, &index)?;
    Ok(entry)
}

#[tauri::command]
fn load_library_playlist(id: String) -> Result<String, String> {
    let path = playlists_dir()?.join(format!("{id}.pcue"));
    std::fs::read_to_string(&path).map_err(|_| "저장해 둔 재생 목록을 찾지 못했습니다".into())
}

#[tauri::command]
fn delete_library_playlist(id: String) -> Result<(), String> {
    let dir = playlists_dir()?;
    let mut index = read_library_index(&dir);
    let before = index.entries.len();
    index.entries.retain(|e| e.id != id);
    if index.entries.len() == before {
        return Err("저장해 둔 재생 목록을 찾지 못했습니다".into());
    }
    write_library_index(&dir, &index)?;
    let _ = std::fs::remove_file(dir.join(format!("{id}.pcue")));
    Ok(())
}

/// Paths handed over by Explorer / a second launch, drained by the UI.
#[tauri::command]
fn take_opened_files(state: State<'_, AppState>) -> Vec<String> {
    state
        .opened
        .lock()
        .map(|mut queued| std::mem::take(&mut *queued))
        .unwrap_or_default()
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
    let mut builder = tauri::Builder::default();

    // Must be first: a second launch (Open with / PCue에 추가) hands paths to this instance.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            shell::ingest_args(app, &args, Some(Path::new(&cwd)));
            shell::focus_main(app);
        }));
    }

    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(AppState {
            engine: EngineSlot(Mutex::new(None)),
            keep_awake: KeepAwake::new(),
            opened: Mutex::new(Vec::new()),
        })
        .invoke_handler(tauri::generate_handler![
            engine_start,
            engine_command,
            engine_restart,
            list_displays,
            set_keep_awake,
            file_exists,
            take_opened_files,
            expand_media_paths,
            load_session,
            save_session,
            read_text_file,
            write_text_file,
            list_library_playlists,
            save_library_playlist,
            load_library_playlist,
            delete_library_playlist,
        ])
        .setup(|app| {
            shell::register();
            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().ok();
            shell::ingest_args(app.handle(), &args, cwd.as_deref());
            Ok(())
        })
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
