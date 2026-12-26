//! Explorer integration: Open with (never default) and the "PCue에 추가" verb.
//! Opened paths are queued until the UI takes them, so a cold start cannot drop files.

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

pub const OPENED_EVENT: &str = "opened-files";

/// Collect existing files and folders from argv. `--add` is accepted and ignored.
pub fn paths_from_args(args: &[String], cwd: Option<&Path>) -> Vec<String> {
    let mut out = Vec::new();
    for (i, arg) in args.iter().enumerate() {
        if i == 0 || arg == "--add" || arg.starts_with('-') {
            continue;
        }
        let mut path = PathBuf::from(arg);
        if path.is_relative() {
            if let Some(cwd) = cwd {
                path = cwd.join(path);
            }
        }
        if path.exists() {
            out.push(path.to_string_lossy().into_owned());
        }
    }
    out
}

pub fn ingest_args(app: &AppHandle, args: &[String], cwd: Option<&Path>) {
    let paths = paths_from_args(args, cwd);
    if paths.is_empty() {
        return;
    }
    if let Some(state) = app.try_state::<crate::AppState>() {
        if let Ok(mut queued) = state.opened.lock() {
            queued.extend(paths);
        }
    }
    let _ = app.emit(OPENED_EVENT, ());
}

pub fn focus_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn register() {
    #[cfg(windows)]
    windows_shell::register();
}

#[cfg(windows)]
mod windows_shell {
    use super::*;
    use winreg::enums::*;
    use winreg::RegKey;

    const VERB: &str = "PCue.Add";
    const VERB_LABEL: &str = "PCue에 추가";
    const PROGID: &str = "PCue.Media";
    const APP_KEY: &str = "PCue";

    pub fn register() {
        let Ok(exe) = std::env::current_exe() else { return };
        let exe = exe.to_string_lossy().into_owned();
        let exe_name = Path::new(&exe)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "pcue.exe".into());
        let command = format!("\"{exe}\" --add \"%1\"");
        let icon = format!("\"{exe}\",0");
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);

        let _ = write_progid(&hkcu, &command, &icon);
        let _ = write_open_with_app(&hkcu, &exe_name, &command, &icon);
        let _ = write_capabilities(&hkcu);
        for ext in crate::MEDIA_EXTENSIONS {
            let _ = write_extension(&hkcu, ext, &command, &icon);
        }
        let _ = write_verb(&hkcu, r"Software\Classes\Directory\shell", &command, &icon);
        notify_shell();
    }

    fn write_progid(hkcu: &RegKey, command: &str, icon: &str) -> std::io::Result<()> {
        let (key, _) = hkcu.create_subkey(format!(r"Software\Classes\{PROGID}"))?;
        key.set_value("", &APP_KEY)?;
        let (icon_key, _) = hkcu.create_subkey(format!(r"Software\Classes\{PROGID}\DefaultIcon"))?;
        icon_key.set_value("", &icon)?;
        write_open_command(hkcu, &format!(r"Software\Classes\{PROGID}\shell\open"), command)
    }

    fn write_open_with_app(
        hkcu: &RegKey,
        exe_name: &str,
        command: &str,
        icon: &str,
    ) -> std::io::Result<()> {
        let base = format!(r"Software\Classes\Applications\{exe_name}");
        let (key, _) = hkcu.create_subkey(&base)?;
        key.set_value("FriendlyAppName", &APP_KEY)?;
        let (icon_key, _) = hkcu.create_subkey(format!(r"{base}\DefaultIcon"))?;
        icon_key.set_value("", &icon)?;
        write_open_command(hkcu, &format!(r"{base}\shell\open"), command)?;
        let (types, _) = hkcu.create_subkey(format!(r"{base}\SupportedTypes"))?;
        for ext in crate::MEDIA_EXTENSIONS {
            types.set_value(format!(".{ext}"), &"")?;
        }
        Ok(())
    }

    fn write_capabilities(hkcu: &RegKey) -> std::io::Result<()> {
        let (registered, _) = hkcu.create_subkey(r"Software\RegisteredApplications")?;
        registered.set_value(APP_KEY, &r"Software\PCue\Capabilities")?;
        let (caps, _) = hkcu.create_subkey(r"Software\PCue\Capabilities")?;
        caps.set_value("ApplicationName", &APP_KEY)?;
        caps.set_value(
            "ApplicationDescription",
            &"현장용 음원·영상 재생기",
        )?;
        let (assoc, _) = hkcu.create_subkey(r"Software\PCue\Capabilities\FileAssociations")?;
        for ext in crate::MEDIA_EXTENSIONS {
            assoc.set_value(format!(".{ext}"), &PROGID)?;
        }
        Ok(())
    }

    fn write_extension(hkcu: &RegKey, ext: &str, command: &str, icon: &str) -> std::io::Result<()> {
        let (open_with, _) =
            hkcu.create_subkey(format!(r"Software\Classes\.{ext}\OpenWithProgids"))?;
        open_with.set_value(PROGID, &"")?;
        write_verb(
            hkcu,
            &format!(r"Software\Classes\SystemFileAssociations\.{ext}\shell"),
            command,
            icon,
        )
    }

    fn write_verb(hkcu: &RegKey, shell_key: &str, command: &str, icon: &str) -> std::io::Result<()> {
        let verb = format!(r"{shell_key}\{VERB}");
        let (key, _) = hkcu.create_subkey(&verb)?;
        key.set_value("", &VERB_LABEL)?;
        key.set_value("Icon", &icon)?;
        key.set_value("MultiSelectModel", &"Player")?;
        let (cmd, _) = hkcu.create_subkey(format!(r"{verb}\command"))?;
        cmd.set_value("", &command)?;
        Ok(())
    }

    fn write_open_command(hkcu: &RegKey, open_key: &str, command: &str) -> std::io::Result<()> {
        let (key, _) = hkcu.create_subkey(open_key)?;
        key.set_value("MultiSelectModel", &"Player")?;
        let (cmd, _) = hkcu.create_subkey(format!(r"{open_key}\command"))?;
        cmd.set_value("", &command)?;
        Ok(())
    }

    fn notify_shell() {
        use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
        unsafe {
            SHChangeNotify(
                SHCNE_ASSOCCHANGED as i32,
                SHCNF_IDLIST,
                std::ptr::null(),
                std::ptr::null(),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::paths_from_args;
    use std::fs;

    #[test]
    fn collects_existing_paths_and_skips_flags() {
        let dir = std::env::temp_dir().join("pcue-shell-args");
        let _ = fs::create_dir_all(&dir);
        let file = dir.join("clip.mp4");
        fs::write(&file, b"x").unwrap();
        let args = vec![
            "pcue.exe".into(),
            "--add".into(),
            file.to_string_lossy().into_owned(),
            "--unused".into(),
            dir.join("missing.mp4").to_string_lossy().into_owned(),
        ];
        let got = paths_from_args(&args, None);
        assert_eq!(got, vec![file.to_string_lossy().into_owned()]);
        let _ = fs::remove_file(&file);
    }

    #[test]
    fn resolves_relative_paths_against_cwd() {
        let dir = std::env::temp_dir().join("pcue-shell-rel");
        let _ = fs::create_dir_all(&dir);
        let file = dir.join("song.mp3");
        fs::write(&file, b"x").unwrap();
        let args = vec!["pcue.exe".into(), "song.mp3".into()];
        let got = paths_from_args(&args, Some(&dir));
        assert_eq!(got, vec![file.to_string_lossy().into_owned()]);
        let _ = fs::remove_file(&file);
    }
}
