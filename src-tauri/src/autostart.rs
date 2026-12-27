//! Start at login, in the tray and without a window.

use tauri::{plugin::TauriPlugin, AppHandle, Wry};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

use crate::error::{AppError, AppResult};

const HIDDEN: &str = "--hidden";

pub fn plugin() -> TauriPlugin<Wry> {
    tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN]))
}

pub fn started_at_login() -> bool {
    std::env::args().any(|arg| arg == HIDDEN)
}

/// Refresh the entry on every start, so it follows the app if it was moved.
/// Development builds leave the system alone.
pub fn startup(app: &AppHandle, enabled: bool) -> AppResult<()> {
    if cfg!(debug_assertions) || !enabled {
        return Ok(());
    }
    apply(app, true)
}

pub fn apply(app: &AppHandle, enabled: bool) -> AppResult<()> {
    let autostart = app.autolaunch();
    let result = if enabled {
        autostart.enable()
    } else if autostart.is_enabled().unwrap_or(false) {
        autostart.disable()
    } else {
        Ok(())
    };
    result.map_err(|e| AppError::File(format!("Starting at login could not be changed: {e}")))
}
