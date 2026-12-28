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
    session::{self, Mode, Placement, Rect},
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
    let keys = |s: &Settings| {
        [
            &s.shortcut,
            &s.same_shortcut,
            &s.video_shortcut,
            &s.game_shortcut,
        ]
        .map(String::clone)
    };
    if keys(&settings) != keys(&previous) {
        if let Err(error) = shortcut::register(&app, &settings) {
            // Keep the old shortcuts working when a new one is refused.
            let _ = shortcut::register(&app, &previous);
            return Err(error);
        }
    }
    if settings.autostart != previous.autostart {
        autostart::apply(&app, settings.autostart)?;
    }
    settings::store(&app, &settings)?;
    *state.settings.lock().unwrap() = settings.clone();
    if settings.tray_only != previous.tray_only {
        // The settings are open in this window, so it is visible.
        session::show_main(&app);
    }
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
pub fn overlay_mode(state: State<AppState>) -> Option<Mode> {
    state.sessions.mode()
}

#[tauri::command]
pub fn overlay_last_area(window: WebviewWindow, state: State<AppState>) -> Placement {
    state.sessions.placement(window.label())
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
    session::focus_overlay(&window);
}

/// Window and window parts under a pixel, from large to small.
#[tauri::command]
pub async fn overlay_targets(
    app: AppHandle,
    window: WebviewWindow,
    x: u32,
    y: u32,
) -> AppResult<Option<session::Targets>> {
    let label = window.label().to_owned();
    in_background(move || session::targets(&app, &label, x, y)).await
}

#[tauri::command]
pub async fn finish_capture(app: AppHandle, window: WebviewWindow, rect: Rect) -> AppResult<()> {
    session::finish(&app, window.label(), rect)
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
    let recording = app.state::<AppState>().recorder.path();
    let mut captures = output::list_captures(&save_folder(&app)?)?;
    captures.retain(|c| Some(&c.path) != recording.as_ref());
    Ok(captures)
}

#[tauri::command]
pub async fn capture_thumbnail(app: AppHandle, name: String) -> AppResult<Response> {
    let folder = save_folder(&app)?;
    let image = match output::video_path(&folder, &name) {
        #[cfg(windows)]
        Ok(path) => crate::video_windows::thumbnail(&path, 320, 200).map_err(AppError::File)?,
        _ => output::read_capture(&folder, &name)?.0,
    };
    Ok(Response::new(output::pack(&output::thumbnail(
        image, 320, 200,
    ))))
}

#[tauri::command]
pub async fn open_capture(app: AppHandle, name: String) -> AppResult<Response> {
    let (image, path) = output::read_capture(&save_folder(&app)?, &name)?;
    Ok(Response::new(output::pack_with_path(&image, Some(&path))))
}

/// Path of a video, which the UI may read from then on.
#[tauri::command]
pub fn video_file(app: AppHandle, name: String) -> AppResult<PathBuf> {
    let path = output::video_path(&save_folder(&app)?, &name)?;
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| AppError::File(e.to_string()))?;
    Ok(path)
}

/// Puts the file itself on the clipboard, to paste into a chat or a folder.
#[tauri::command]
pub async fn copy_file(app: AppHandle, name: String) -> AppResult<()> {
    let files = output::capture_paths(&save_folder(&app)?, &[name])?;
    app.state::<AppState>().clipboard.write_files(&files)
}

/// Opens the file manager, with the file selected where the system can do that.
#[tauri::command]
pub async fn show_in_folder(app: AppHandle, name: String) -> AppResult<()> {
    let files = output::capture_paths(&save_folder(&app)?, &[name])?;
    for file in files {
        #[cfg(windows)]
        let mut command = {
            use std::os::windows::process::CommandExt;
            let path = file.to_string_lossy().replace('/', "\\");
            let mut command = std::process::Command::new("explorer.exe");
            command.raw_arg(format!("/select,\"{path}\""));
            command
        };
        #[cfg(target_os = "macos")]
        let mut command = {
            let mut command = std::process::Command::new("/usr/bin/open");
            command.arg("-R").arg(&file);
            command
        };
        #[cfg(target_os = "linux")]
        let mut command = {
            let mut command = std::process::Command::new("xdg-open");
            command.args(file.parent());
            command
        };
        let mut child = command
            .spawn()
            .map_err(|e| AppError::File(format!("The folder could not be opened: {e}")))?;
        std::thread::spawn(move || child.wait());
    }
    Ok(())
}

/// Milliseconds since the recording started.
#[tauri::command]
pub fn recording_time(state: State<AppState>) -> u64 {
    state.recorder.elapsed().as_millis() as u64
}

#[tauri::command]
pub fn stop_recording(state: State<AppState>) {
    state.recorder.stop();
}

/// Moves captures to the Recycle Bin, or deletes them for good. The user can refuse if the bin is not
/// possible, so look at the folder afterwards to see what is gone.
#[tauri::command]
pub async fn delete_captures(
    app: AppHandle,
    window: WebviewWindow,
    names: Vec<String>,
    for_good: bool,
) -> AppResult<()> {
    let files = output::capture_paths(&save_folder(&app)?, &names)?;
    #[cfg(windows)]
    let owner = window.hwnd().map_or(0, |handle| handle.0 as isize);
    #[cfg(not(windows))]
    let (owner, _) = (0, window);
    in_background(move || {
        if for_good {
            recycle::delete(&files)
        } else {
            recycle::recycle(&files, owner)
        }
    })
    .await?
    .map_err(|e| AppError::File(format!("The files could not be deleted: {e}")))
}

/// Gives a capture another name, without extension, and returns its new path.
#[tauri::command]
pub async fn rename_capture(app: AppHandle, name: String, title: String) -> AppResult<PathBuf> {
    output::rename(&save_folder(&app)?, &name, &title)
}

/// Languages text can be read in; empty where that is not possible.
#[tauri::command]
pub async fn text_languages() -> AppResult<Vec<ocr::Language>> {
    in_background(ocr::languages).await
}

/// The image is the request body, the language tag a header.
#[tauri::command]
pub async fn read_text(request: Request<'_>) -> AppResult<Vec<Vec<ocr::Word>>> {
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

/// Without a name the text gets the next free number.
#[tauri::command]
pub async fn save_text(app: AppHandle, name: Option<String>, text: String) -> AppResult<PathBuf> {
    output::save_text(&save_folder(&app)?, name.as_deref(), &text)
}

#[tauri::command]
pub async fn open_text(app: AppHandle, name: String) -> AppResult<String> {
    output::read_text(&save_folder(&app)?, &name)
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
    std::thread::spawn(move || {
        app.state::<AppState>().recorder.stop_and_wait();
        app.exit(0);
    });
}
