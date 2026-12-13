use pcue_engine::Rect;
use serde::Serialize;
use tauri::AppHandle;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayDto {
    pub id: String,
    pub label: String,
    pub is_primary: bool,
    /// Physical pixels, as mpv expects for `--geometry`.
    pub bounds: Rect,
}

pub fn list_displays(app: &AppHandle) -> Result<Vec<DisplayDto>, String> {
    let monitors = app
        .available_monitors()
        .map_err(|e| format!("디스플레이 목록을 읽지 못했습니다: {e}"))?;
    let primary = app.primary_monitor().ok().flatten();
    let primary_pos = primary.as_ref().map(|m| *m.position());

    Ok(monitors
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let pos = *m.position();
            let size = *m.size();
            let is_primary = primary_pos.map_or(i == 0, |p| p == pos);
            let role = if is_primary { "주 모니터" } else { "보조 모니터" };
            DisplayDto {
                id: m
                    .name()
                    .cloned()
                    .unwrap_or_else(|| format!("{}:{}", pos.x, pos.y)),
                label: format!("{}: {role} ({}×{})", i + 1, size.width, size.height),
                is_primary,
                bounds: Rect {
                    x: pos.x,
                    y: pos.y,
                    width: size.width,
                    height: size.height,
                },
            }
        })
        .collect())
}
