use std::time::Duration;

use tauri::{plugin::TauriPlugin, AppHandle, Manager, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::{
    error::{AppError, AppResult},
    session::{self, Mode},
    settings::Settings,
    AppState,
};

pub fn plugin() -> TauriPlugin<Wry> {
    tauri_plugin_global_shortcut::Builder::new().build()
}

/// Replace the current shortcuts. An empty one is off. If one of them fails,
/// the other still works.
pub fn register(app: &AppHandle, settings: &Settings) -> AppResult<()> {
    let _ = app.global_shortcut().unregister_all();
    let capabilities = app.state::<AppState>().provider.capabilities();
    if !capabilities.global_shortcut {
        return Ok(());
    }
    let capture = add(app, &settings.shortcut, Mode::Region);
    if !capabilities.video {
        return capture;
    }
    let video = if same(&settings.shortcut, &settings.video_shortcut) {
        Err(AppError::Shortcut(
            "Captures and videos need different shortcuts. Change one of them in Settings.".into(),
        ))
    } else {
        add(app, &settings.video_shortcut, Mode::Video)
    };
    capture.and(video)
}

fn add(app: &AppHandle, shortcut: &str, mode: Mode) -> AppResult<()> {
    if shortcut.is_empty() {
        return Ok(());
    }
    app.global_shortcut()
        .on_shortcut(shortcut, move |app, _, event| {
            if event.state() == ShortcutState::Pressed {
                session::start(app, mode, Duration::ZERO);
            }
        })
        .map_err(|_| {
            let keys = shortcut.replace("CommandOrControl", "Ctrl").replace("Control", "Ctrl");
            AppError::Shortcut(format!(
                "The shortcut {keys} is not available; another app may be using it. Choose another in Settings, or use the tray icon."
            ))
        })
}

/// The same keys can be written in several ways.
fn same(a: &str, b: &str) -> bool {
    matches!((a.parse::<Shortcut>(), b.parse::<Shortcut>()), (Ok(a), Ok(b)) if a == b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_the_same_keys() {
        assert!(same("Control+Shift+KeyS", "Shift+Control+S"));
        #[cfg(not(target_os = "macos"))]
        assert!(same("CommandOrControl+Shift+S", "Control+Shift+S"));
        assert!(!same("Control+Shift+S", "Control+Shift+R"));
        assert!(!same("", ""));
    }

    #[test]
    fn defaults_are_valid_and_different() {
        let settings = Settings::default();
        assert!(settings.shortcut.parse::<Shortcut>().is_ok());
        assert!(settings.video_shortcut.parse::<Shortcut>().is_ok());
        assert!(!same(&settings.shortcut, &settings.video_shortcut));
    }
}
