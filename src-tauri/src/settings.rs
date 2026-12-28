use std::{fs, path::PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub shortcut: String,
    pub video_shortcut: String,
    /// Saves the whole display without showing anything, for games.
    pub game_shortcut: String,
    pub delay_seconds: u64,
    pub include_cursor: bool,
    pub onboarded: bool,
    /// Folder for automatic saves; `None` means Pictures/Snipix.
    pub save_dir: Option<PathBuf>,
    /// Keep the selection open for fine adjustment instead of saving on release.
    pub adjust_selection: bool,
    /// Start in the tray at login, so the shortcut is always available.
    pub autostart: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            shortcut: "CommandOrControl+Shift+S".into(),
            // Not V: many programs paste without formatting with that.
            video_shortcut: "CommandOrControl+Shift+R".into(),
            game_shortcut: "CommandOrControl+Shift+F12".into(),
            delay_seconds: 0,
            include_cursor: false,
            onboarded: false,
            save_dir: None,
            adjust_selection: false,
            autostart: true,
        }
    }
}

fn path(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("settings.json"))
        .map_err(|e| AppError::File(format!("No settings folder: {e}")))
}

/// A missing or damaged file falls back to defaults; the app must still start.
pub fn load(app: &AppHandle) -> Settings {
    path(app)
        .ok()
        .and_then(|p| fs::read(p).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn store(app: &AppHandle, settings: &Settings) -> AppResult<()> {
    let write = || -> std::io::Result<()> {
        let path = path(app).map_err(std::io::Error::other)?;
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        // Replace in one step so a crash cannot leave half a file.
        let temp = path.with_extension("tmp");
        fs::write(&temp, serde_json::to_vec_pretty(settings)?)?;
        fs::rename(temp, path)
    };
    write().map_err(|e| AppError::File(format!("Settings could not be saved: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_fields_use_defaults() {
        let settings: Settings = serde_json::from_str(r#"{"delaySeconds":3}"#).unwrap();
        assert_eq!(
            settings,
            Settings {
                delay_seconds: 3,
                ..Default::default()
            }
        );
    }
}
