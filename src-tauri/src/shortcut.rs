use std::time::Duration;

use tauri::{plugin::TauriPlugin, AppHandle, Manager, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::{
    error::{AppError, AppResult},
    session::{self, Mode},
    AppState,
};

pub fn plugin() -> TauriPlugin<Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| {
            if event.state() == ShortcutState::Pressed {
                session::start(app, Mode::Region, Duration::ZERO);
            }
        })
        .build()
}

/// Replace the current shortcut. An empty string turns it off.
pub fn register(app: &AppHandle, shortcut: &str) -> AppResult<()> {
    let shortcuts = app.global_shortcut();
    let _ = shortcuts.unregister_all();
    if shortcut.is_empty()
        || !app
            .state::<AppState>()
            .provider
            .capabilities()
            .global_shortcut
    {
        return Ok(());
    }
    shortcuts.register(shortcut).map_err(|_| {
        AppError::Shortcut(format!(
            "The shortcut {shortcut} is not available; another app may be using it. Choose another in Settings, or use the tray icon."
        ))
    })
}
