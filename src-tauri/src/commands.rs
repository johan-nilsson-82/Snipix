use std::{path::PathBuf, time::Duration};

use image::RgbaImage;
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager, State, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;

use crate::{
    capture::Capabilities,
    error::{AppError, AppResult},
    output,
    session::{self, Action, Mode, Rect},
    settings::{self, Settings},
    shortcut, AppState,
};

#[tauri::command]
pub fn capabilities(state: State<AppState>) -> Capabilities {
    state.provider.capabilities()
}

#[tauri::command]
pub fn get_settings(state: State<AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
pub async fn set_settings(app: AppHandle, settings: Settings) -> AppResult<Settings> {
    let state = app.state::<AppState>();
    let previous = state.settings.lock().unwrap().clone();
    if settings.shortcut != previous.shortcut {
        if let Err(error) = shortcut::register(&app, &settings.shortcut) {
            // Keep the old shortcut working when the new one is refused.
            let _ = shortcut::register(&app, &previous.shortcut);
            return Err(error);
        }
    }
    settings::store(&app, &settings)?;
    *state.settings.lock().unwrap() = settings.clone();
    Ok(settings)
}

/// Problem found while starting up, reported once the UI can show it.
#[tauri::command]
pub fn startup_error(state: State<AppState>) -> Option<AppError> {
    state.startup_error.lock().unwrap().take()
}

#[tauri::command]
pub async fn start_capture(app: AppHandle, mode: Mode) {
    let delay = app
        .state::<AppState>()
        .settings
        .lock()
        .unwrap()
        .delay_seconds;
    session::start(&app, mode, Duration::from_secs(delay.min(60)));
}

#[tauri::command]
pub async fn overlay_frame(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> AppResult<Response> {
    state
        .sessions
        .frame_bytes(window.label())
        .map(Response::new)
}

#[tauri::command]
pub async fn overlay_ready(app: AppHandle, window: WebviewWindow) {
    session::overlay_ready(&app, &window);
}

#[tauri::command]
pub async fn overlay_focus(window: WebviewWindow) {
    let _ = window.set_focus();
}

#[tauri::command]
pub async fn finish_capture(
    app: AppHandle,
    window: WebviewWindow,
    rect: Rect,
    action: Action,
) -> AppResult<()> {
    session::finish(&app, window.label(), rect, action)
}

#[tauri::command]
pub async fn cancel_capture(app: AppHandle) {
    session::cancel(&app);
}

/// The finished capture, or an empty body if it was already fetched.
#[tauri::command]
pub async fn take_capture(state: State<'_, AppState>) -> AppResult<Response> {
    let image = state.sessions.latest.lock().unwrap().take();
    Ok(Response::new(
        image.map(|i| output::pack(&i)).unwrap_or_default(),
    ))
}

fn request_image(request: &Request) -> AppResult<RgbaImage> {
    match request.body() {
        InvokeBody::Raw(bytes) => output::unpack(bytes),
        InvokeBody::Json(_) => Err(AppError::Invalid("Expected raw image data.".into())),
    }
}

#[tauri::command]
pub async fn copy_image(request: Request<'_>, state: State<'_, AppState>) -> AppResult<()> {
    state.clipboard.write(&request_image(&request)?)
}

#[tauri::command]
pub async fn paste_image(state: State<'_, AppState>) -> AppResult<Response> {
    state
        .clipboard
        .read()
        .map(|image| Response::new(output::pack(&image)))
}

/// Returns the chosen path, or `None` if the user cancelled.
#[tauri::command]
pub async fn save_image(app: AppHandle, request: Request<'_>) -> AppResult<Option<PathBuf>> {
    save_with_dialog(&app, &request_image(&request)?)
}

/// Blocks while the dialog is open; must not run on the main thread.
pub fn save_with_dialog(app: &AppHandle, image: &RgbaImage) -> AppResult<Option<PathBuf>> {
    let state = app.state::<AppState>();
    let remembered = state
        .settings
        .lock()
        .unwrap()
        .save_dir
        .clone()
        .filter(|d| d.is_dir());
    let folder = remembered.or_else(|| app.path().picture_dir().ok());
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Save screenshot")
        .add_filter("PNG image", &["png"])
        .set_file_name(output::unused_name(folder.as_deref()));
    if let Some(dir) = folder {
        dialog = dialog.set_directory(dir);
    }
    if let Some(main) = app
        .get_webview_window(crate::MAIN)
        .filter(|w| w.is_visible().unwrap_or(false))
    {
        dialog = dialog.set_parent(&main);
    }
    let Some(choice) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = choice
        .into_path()
        .map_err(|e| AppError::File(e.to_string()))?;
    output::write_png(image, &path)?;

    let mut settings = state.settings.lock().unwrap();
    settings.save_dir = path.parent().map(Into::into);
    // The image is saved; failing to remember its folder is not worth an error.
    let _ = settings::store(app, &settings);
    Ok(Some(path))
}

#[tauri::command]
pub fn set_unsaved(state: State<AppState>, unsaved: bool) {
    *state.unsaved.lock().unwrap() = unsaved;
}

#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}
