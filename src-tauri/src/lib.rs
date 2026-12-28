mod autostart;
mod capture;
#[cfg(windows)]
mod clipboard_windows;
mod commands;
mod error;
mod names;
mod ocr;
mod output;
mod recorder;
mod recycle;
mod session;
mod settings;
mod shortcut;
#[cfg(windows)]
mod video_windows;

use std::{sync::Mutex, time::Duration};

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};

use capture::{CaptureProvider, XcapProvider};
use error::AppError;
use session::{Mode, Sessions};
use settings::Settings;

pub const MAIN: &str = "main";

pub struct AppState {
    provider: Box<dyn CaptureProvider>,
    sessions: Sessions,
    recorder: recorder::Recorder,
    clipboard: output::ClipboardState,
    settings: Mutex<Settings>,
    startup_error: Mutex<Option<AppError>>,
    unsaved: Mutex<bool>,
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            session::show_main(app)
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(autostart::plugin())
        .plugin(shortcut::plugin())
        .setup(|app| {
            let handle = app.handle();
            let settings = settings::load(handle);
            let initial = settings.clone();
            app.manage(AppState {
                provider: Box::new(XcapProvider),
                sessions: Sessions::default(),
                recorder: Default::default(),
                clipboard: Default::default(),
                settings: Mutex::new(settings),
                startup_error: Mutex::new(None),
                unsaved: Mutex::new(false),
            });
            let problem = shortcut::register(handle, &initial)
                .and(autostart::startup(handle, initial.autostart))
                .err();
            // At login stay in the tray, unless something needs attention.
            let show = problem.is_some() || !autostart::started_at_login();
            if let Some(error) = problem {
                *app.state::<AppState>().startup_error.lock().unwrap() = Some(error);
            }
            build_tray(handle)?;
            session::show_in_dock(handle, false);
            if show {
                session::show_main(handle);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the editor keeps Snipix, and any open images, in the tray.
            if let (MAIN, WindowEvent::CloseRequested { api, .. }) = (window.label(), event) {
                api.prevent_close();
                let _ = window.hide();
                session::show_in_dock(window.app_handle(), false);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::capabilities,
            commands::get_settings,
            commands::set_settings,
            commands::startup_error,
            commands::start_capture,
            commands::overlay_mode,
            commands::overlay_frame,
            commands::overlay_ready,
            commands::overlay_focus,
            commands::overlay_targets,
            commands::overlay_last_area,
            commands::finish_capture,
            commands::cancel_capture,
            commands::take_capture,
            commands::copy_image,
            commands::paste_image,
            commands::save_image,
            commands::save_image_as,
            commands::get_save_folder,
            commands::choose_folder,
            commands::list_captures,
            commands::capture_thumbnail,
            commands::open_capture,
            commands::video_file,
            commands::copy_file,
            commands::show_in_folder,
            commands::recording_time,
            commands::stop_recording,
            commands::delete_captures,
            commands::rename_capture,
            commands::text_languages,
            commands::read_text,
            commands::save_text,
            commands::open_text,
            commands::copy_text,
            commands::set_unsaved,
            commands::quit,
        ])
        .build(tauri::generate_context!())
        .expect("failed to start Snipix")
        .run(|_app, _event| {
            // macOS does not start a second copy, but tells the one in the background.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = _event
            {
                session::show_main(_app);
            }
        });
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(
                app,
                "region",
                "Capture window or region",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(app, "same", "Capture the same area", true, None::<&str>)?,
            &MenuItem::with_id(app, "display", "Capture full display", true, None::<&str>)?,
            #[cfg(windows)]
            &MenuItem::with_id(app, "video", "Record or stop video", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "open", "Open Snipix", true, None::<&str>)?,
            &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?,
        ],
    )?;
    // Lets the tray menu itself disappear before the screen is captured.
    let menu_delay = Duration::from_millis(300);
    TrayIconBuilder::with_id("tray")
        .icon(app.default_window_icon().expect("bundled icon").clone())
        .tooltip("Snipix")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "region" => session::start(app, Mode::Region, menu_delay),
            "same" => session::start(app, Mode::Same, menu_delay),
            "display" => session::start(app, Mode::Display, menu_delay),
            "video" => session::start(app, Mode::Video, menu_delay),
            "open" => session::show_main(app),
            "quit" => request_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                session::show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn request_quit(app: &AppHandle) {
    if *app.state::<AppState>().unsaved.lock().unwrap() {
        session::show_main(app);
        let _ = app.emit_to(MAIN, "quit-requested", ());
    } else {
        commands::quit(app.clone());
    }
}
