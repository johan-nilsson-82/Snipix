use std::time::Duration;

use tauri::{plugin::TauriPlugin, AppHandle, Manager, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::{
    error::{AppError, AppResult},
    session::{self, Mode},
    settings::Settings,
    AppState,
};

type Action = fn(&AppHandle);

pub fn plugin() -> TauriPlugin<Wry> {
    tauri_plugin_global_shortcut::Builder::new().build()
}

/// Replace the current shortcuts. An empty one is off. If one of them fails,
/// the others still work.
pub fn register(app: &AppHandle, settings: &Settings) -> AppResult<()> {
    let _ = app.global_shortcut().unregister_all();
    let capabilities = app.state::<AppState>().provider.capabilities();
    if !capabilities.global_shortcut {
        return Ok(());
    }
    let mut actions: Vec<(&str, Action)> = vec![
        (&settings.shortcut, |app| {
            session::start(app, Mode::Region, Duration::ZERO)
        }),
        (&settings.same_shortcut, |app| {
            session::start(app, Mode::Same, Duration::ZERO)
        }),
        (&settings.game_shortcut, session::quick),
    ];
    if capabilities.video {
        actions.push((&settings.video_shortcut, |app| {
            session::start(app, Mode::Video, Duration::ZERO)
        }));
    }
    let mut result = Ok(());
    for (i, (keys, action)) in actions.iter().enumerate() {
        let added = if actions[..i].iter().any(|(other, _)| same(other, keys)) {
            Err(AppError::Shortcut(
                "Two shortcuts use the same keys. Change one of them in Settings.".into(),
            ))
        } else {
            add(app, keys, *action)
        };
        result = result.and(added);
    }
    result
}

fn add(app: &AppHandle, shortcut: &str, action: Action) -> AppResult<()> {
    if shortcut.is_empty() {
        return Ok(());
    }
    app.global_shortcut()
        .on_shortcut(shortcut, move |app, _, event| {
            if event.state() == ShortcutState::Pressed {
                action(app);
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
        let all = [
            &settings.shortcut,
            &settings.same_shortcut,
            &settings.video_shortcut,
            &settings.game_shortcut,
        ];
        for (i, keys) in all.iter().enumerate() {
            assert!(keys.parse::<Shortcut>().is_ok());
            assert!(!all[..i].iter().any(|other| same(other, keys)));
        }
    }
}
