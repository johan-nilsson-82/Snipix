use std::{path::PathBuf, time::Duration};

use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager, State, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;

use crate::{
    autostart,
    capture::Capabilities,
    error::{AppError, AppResult},
    ocr,
    output::{self, SavedCapture},
    recycle,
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
    if settings.autostart != previous.autostart {
        autostart::apply(&app, settings.autostart)?;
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

/// Window and window parts under a pixel, from large to small.
#[tauri::command]
pub async fn overlay_targets(
    app: AppHandle,
    window: WebviewWindow,
    x: u32,
    y: u32,
) -> AppResult<Vec<Rect>> {
    let label = window.label().to_owned();
    in_background(move || session::targets(&app, &label, x, y)).await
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
    let latest = state.sessions.latest.lock().unwrap().take();
    Ok(Response::new(
        latest
            .map(|(image, path)| output::pack_with_path(&image, path.as_deref()))
            .unwrap_or_default(),
    ))
}

fn request_bytes<'a>(request: &'a Request) -> AppResult<&'a [u8]> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err(AppError::Invalid("Expected raw image data.".into())),
    }
}

#[tauri::command]
pub async fn copy_image(request: Request<'_>, state: State<'_, AppState>) -> AppResult<()> {
    state
        .clipboard
        .write(&output::unpack(request_bytes(&request)?)?)
}

#[tauri::command]
pub async fn paste_image(state: State<'_, AppState>) -> AppResult<Response> {
    state
        .clipboard
        .read()
        .map(|image| Response::new(output::pack(&image)))
}

/// Where captures are saved without asking.
pub fn save_folder(app: &AppHandle) -> AppResult<PathBuf> {
    if let Some(dir) = app
        .state::<AppState>()
        .settings
        .lock()
        .unwrap()
        .save_dir
        .clone()
    {
        return Ok(dir);
    }
    app.path()
        .picture_dir()
        .map(|dir| dir.join("Snipix"))
        .map_err(|e| AppError::File(format!("No Pictures folder: {e}. Choose one in Settings.")))
}

#[tauri::command]
pub fn get_save_folder(app: AppHandle) -> AppResult<PathBuf> {
    save_folder(&app)
}

#[tauri::command]
pub async fn list_captures(app: AppHandle) -> AppResult<Vec<SavedCapture>> {
    output::list_captures(&save_folder(&app)?)
}

#[tauri::command]
pub async fn capture_thumbnail(app: AppHandle, name: String) -> AppResult<Response> {
    let (image, _) = output::read_capture(&save_folder(&app)?, &name)?;
    Ok(Response::new(output::pack(&output::thumbnail(
        image, 320, 200,
    ))))
}

#[tauri::command]
pub async fn open_capture(app: AppHandle, name: String) -> AppResult<Response> {
    let (image, path) = output::read_capture(&save_folder(&app)?, &name)?;
    Ok(Response::new(output::pack_with_path(&image, Some(&path))))
}

/// Moves captures to the Recycle Bin. The user can refuse if that is not
/// possible, so look at the folder afterwards to see what is gone.
#[tauri::command]
pub async fn delete_captures(
    app: AppHandle,
    window: WebviewWindow,
    names: Vec<String>,
) -> AppResult<()> {
    let files = output::capture_paths(&save_folder(&app)?, &names)?;
    #[cfg(windows)]
    let owner = window.hwnd().map_or(0, |handle| handle.0 as isize);
    #[cfg(not(windows))]
    let (owner, _) = (0, window);
    in_background(move || recycle::recycle(&files, owner))
        .await?
        .map_err(|e| AppError::File(format!("The pictures could not be deleted: {e}")))
}

/// Languages text can be read in; empty where that is not possible.
#[tauri::command]
pub async fn text_languages() -> AppResult<Vec<ocr::Language>> {
    in_background(ocr::languages).await
}

/// The image is the request body, the language tag a header.
#[tauri::command]
pub async fn read_text(request: Request<'_>) -> AppResult<String> {
    let image = output::unpack(request_bytes(&request)?)?;
    let language = request.headers().get("language");
    let language = language
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| AppError::Invalid("No language was given.".into()))?
        .to_owned();
    in_background(move || ocr::read(&image, &language))
        .await?
        .map_err(|e| AppError::Capture(format!("The text could not be read: {e}")))
}

#[tauri::command]
pub async fn copy_text(state: State<'_, AppState>, text: String) -> AppResult<()> {
    state.clipboard.write_text(text)
}

async fn in_background<T: Send + 'static>(
    run: impl FnOnce() -> T + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|e| AppError::Invalid(e.to_string()))
}

#[tauri::command]
pub async fn choose_folder(app: AppHandle, window: WebviewWindow) -> AppResult<Option<PathBuf>> {
    app.dialog()
        .file()
        .set_title("Folder for screenshots")
        .set_parent(&window)
        .blocking_pick_folder()
        .map(|choice| {
            choice
                .into_path()
                .map_err(|e| AppError::File(e.to_string()))
        })
        .transpose()
}

/// Update the image's own file, or give it the next number if it has none.
#[tauri::command]
pub async fn save_image(app: AppHandle, request: Request<'_>) -> AppResult<PathBuf> {
    let (image, path) = output::unpack_with_path(request_bytes(&request)?)?;
    match path {
        Some(path) => output::write_png(&image, &path).map(|()| path),
        None => output::save_numbered(&image, &save_folder(&app)?),
    }
}

/// Returns the chosen path, or `None` if the user cancelled.
#[tauri::command]
pub async fn save_image_as(
    app: AppHandle,
    window: WebviewWindow,
    request: Request<'_>,
) -> AppResult<Option<PathBuf>> {
    let image = output::unpack(request_bytes(&request)?)?;
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Save screenshot")
        .set_parent(&window)
        .add_filter("PNG image", &["png"]);
    if let Some(dir) = save_folder(&app).ok().filter(|d| d.is_dir()) {
        dialog = dialog.set_directory(dir);
    }
    let Some(choice) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = choice
        .into_path()
        .map_err(|e| AppError::File(e.to_string()))?;
    output::write_png(&image, &path)?;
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
