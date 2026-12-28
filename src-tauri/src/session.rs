//! One capture from start to finish. All displays are captured first, then
//! each gets an overlay window showing its frozen frame ("capture-then-select").
//! The selection is therefore made on the exact pixels that are exported, and
//! no overlay can end up in the picture.

use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    thread,
    time::Duration,
};

use image::{imageops, RgbaImage};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::{
    capture::{self, Area, Display, Frame, Window},
    commands,
    error::{AppError, AppResult},
    output, recorder, settings, AppState, MAIN,
};

const OVERLAY_PREFIX: &str = "overlay-";
/// Time for the compositor to remove our own window from the screen.
const HIDE_DELAY: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Region,
    /// Adjust a box that starts where it was the last time.
    Same,
    Display,
    /// Select a region, then record it instead of saving a picture.
    Video,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// Where the box of `Mode::Same` was used last.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct LastArea {
    /// Left, top, width and height of the display.
    display: (i32, i32, u32, u32),
    rect: Rect,
}

/// Tells an overlay whether the box belongs on its display.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Placement {
    here: bool,
    area: Option<Rect>,
}

fn bounds(display: &Display) -> (i32, i32, u32, u32) {
    (display.x, display.y, display.width, display.height)
}

/// The box goes back to its display. If that is gone or has another size, the
/// box goes to the display at `current`, made smaller if it does not fit.
fn box_place(
    displays: &[&Display],
    last: Option<LastArea>,
    current: usize,
) -> (usize, Option<Rect>) {
    let Some(last) = last else {
        return (current, None);
    };
    if let Some(index) = displays.iter().position(|d| bounds(d) == last.display) {
        return (index, Some(last.rect));
    }
    let area = displays.get(current).map(|display| {
        let width = last.rect.width.min(display.width);
        let height = last.rect.height.min(display.height);
        Rect {
            x: last.rect.x.min(display.width - width),
            y: last.rect.y.min(display.height - height),
            width,
            height,
        }
    });
    (current, area)
}

struct Active {
    id: u64,
    mode: Mode,
    frames: Vec<(String, Frame)>,
    /// Front to back, from the moment of the capture.
    windows: Vec<Window>,
    /// For `Mode::Same`: the overlay with the box, and where the box was.
    place: Option<(String, Option<Rect>)>,
    restore_main: bool,
}

#[derive(Default)]
pub struct Sessions {
    next_id: AtomicU64,
    active: Mutex<Option<Active>>,
    /// Finished capture waiting for the editor to fetch it.
    pub latest: Mutex<Option<(RgbaImage, Option<PathBuf>)>>,
}

impl Sessions {
    fn is_current(&self, id: u64) -> bool {
        self.active
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|a| a.id == id)
    }

    pub fn mode(&self) -> Option<Mode> {
        self.active.lock().unwrap().as_ref().map(|a| a.mode)
    }

    pub fn placement(&self, label: &str) -> Placement {
        let active = self.active.lock().unwrap();
        match active.as_ref().and_then(|a| a.place.as_ref()) {
            Some((host, area)) if host == label => Placement {
                here: true,
                area: *area,
            },
            _ => Placement::default(),
        }
    }

    pub fn frame_bytes(&self, label: &str) -> AppResult<Vec<u8>> {
        let active = self.active.lock().unwrap();
        active
            .iter()
            .flat_map(|a| &a.frames)
            .find(|(l, _)| l == label)
            .map(|(_, frame)| output::pack(&frame.image))
            .ok_or_else(|| AppError::Capture("This capture has ended.".into()))
    }
}

/// Start a capture. If one is already running it is cancelled instead, and a
/// video is stopped, so a second press of the shortcut always gets the user out.
pub fn start(app: &AppHandle, mode: Mode, delay: Duration) {
    if app.state::<AppState>().recorder.stop() {
        return;
    }
    let sessions = &app.state::<AppState>().sessions;
    let id = {
        let mut active = sessions.active.lock().unwrap();
        if active.is_some() {
            drop(active);
            cancel(app);
            return;
        }
        let id = sessions.next_id.fetch_add(1, Ordering::Relaxed);
        let restore_main = main_window(app)
            .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false));
        *active = Some(Active {
            id,
            mode,
            frames: Vec::new(),
            windows: Vec::new(),
            place: None,
            restore_main,
        });
        id
    };
    let app = app.clone();
    thread::spawn(move || {
        if let Err(error) = run(&app, id, mode, delay) {
            if app.state::<AppState>().sessions.is_current(id) {
                close(&app);
                fail(&app, &error);
            }
        }
    });
}

/// Save the whole display in use at once, without showing any window, so that a
/// fullscreen game keeps running. A sound tells whether it worked.
pub fn quick(app: &AppHandle) {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let app = app.clone();
    thread::spawn(move || {
        let _turn = ONE_AT_A_TIME.lock();
        let result = quick_capture(&app);
        output::beep(result.is_ok());
        // The editor may be hidden; it shows this the next time it is opened.
        let _ = match result {
            Ok(saved) => app.emit_to(MAIN, "capture-saved", saved),
            Err(error) => app.emit_to(MAIN, "app-error", error),
        };
    });
}

/// Where it was saved, and what went wrong with the clipboard.
fn quick_capture(app: &AppHandle) -> AppResult<(PathBuf, Option<AppError>)> {
    let state = app.state::<AppState>();
    state.provider.ensure_permission()?;
    let include_cursor = state.settings.lock().unwrap().include_cursor;
    let (x, y) = capture::active_display()
        .or_else(|| app.cursor_position().ok().map(|p| (p.x as i32, p.y as i32)))
        .unwrap_or_default();
    let frame = state.provider.capture_display(x, y, include_cursor)?;
    let folder = commands::save_folder(app);
    let (saved, copied) = output::keep(&frame.image, folder, &state.clipboard);
    Ok((saved?, copied.err()))
}

fn run(app: &AppHandle, id: u64, mode: Mode, delay: Duration) -> AppResult<()> {
    let state = app.state::<AppState>();
    state.provider.ensure_permission()?;
    if let Some(main) = main_window(app) {
        if main.is_visible().unwrap_or(false) {
            let _ = main.hide();
            thread::sleep(HIDE_DELAY);
        }
    }
    thread::sleep(delay);
    if !state.sessions.is_current(id) {
        return Ok(());
    }

    let include_cursor = state.settings.lock().unwrap().include_cursor;
    let windows = capture::windows();
    if let Ok(p) = app.cursor_position() {
        // Browsers need a moment before they describe a page, so ask early.
        let (x, y) = (p.x as i32, p.y as i32);
        if let Some(window) = windows.iter().find(|w| w.area.contains(x, y)) {
            let handle = window.handle;
            thread::spawn(move || capture::parts_at(handle, x, y));
        }
    }
    let mut frames = state.provider.capture_displays(include_cursor)?;
    let current = frame_under_cursor(app, &frames);

    if mode == Mode::Display {
        if !state.sessions.is_current(id) {
            return Ok(());
        }
        close(app);
        save_and_open(app, frames.swap_remove(current).image);
        return Ok(());
    }

    let displays: Vec<_> = frames.iter().map(|f| f.display.clone()).collect();
    let labels: Vec<_> = (0..frames.len())
        .map(|i| format!("{OVERLAY_PREFIX}{id}-{i}"))
        .collect();
    let box_on = (mode == Mode::Same).then(|| {
        let displays: Vec<_> = displays.iter().collect();
        let (index, area) = box_place(&displays, settings::load_area(app), current);
        (labels[index].clone(), area)
    });
    {
        let mut active = state.sessions.active.lock().unwrap();
        match active.as_mut().filter(|a| a.id == id) {
            Some(active) => {
                active.frames = labels.iter().cloned().zip(frames).collect();
                active.windows = windows;
                active.place = box_on;
            }
            None => return Ok(()),
        }
    }
    for (label, display) in labels.iter().zip(&displays) {
        let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
            .title("Snipix selection")
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .focused(false)
            .build()
            .map_err(|e| AppError::Capture(format!("The selection window failed to open: {e}")))?;
        place(&window, display);
        if !state.sessions.is_current(id) {
            let _ = window.destroy();
            return Ok(());
        }
    }
    Ok(())
}

fn place(window: &WebviewWindow, display: &Display) {
    #[cfg(target_os = "macos")]
    {
        let _ = window.set_position(tauri::LogicalPosition::new(display.x, display.y));
        let _ = window.set_size(tauri::LogicalSize::new(display.width, display.height));
    }
    #[cfg(not(target_os = "macos"))]
    {
        // Moving to a display with another scale factor makes the OS resize
        // the window, so the size is applied after the move, and then again.
        for _ in 0..2 {
            let _ = window.set_position(tauri::PhysicalPosition::new(display.x, display.y));
            let _ = window.set_size(tauri::PhysicalSize::new(display.width, display.height));
        }
    }
}

fn frame_under_cursor(app: &AppHandle, frames: &[Frame]) -> usize {
    app.cursor_position()
        .ok()
        .and_then(|p| frames.iter().position(|f| f.display.contains(p.x, p.y)))
        .or_else(|| frames.iter().position(|f| f.display.primary))
        .unwrap_or(0)
}

/// Called by an overlay once its frame is painted, so it never flashes white.
pub fn overlay_ready(app: &AppHandle, window: &WebviewWindow) {
    let focus = {
        let sessions = &app.state::<AppState>().sessions;
        let active = sessions.active.lock().unwrap();
        let Some(active) = active.as_ref() else {
            return;
        };
        let Some((_, frame)) = active.frames.iter().find(|(l, _)| l == window.label()) else {
            return;
        };
        #[cfg(target_os = "linux")]
        if app.state::<AppState>().provider.capabilities().wayland {
            // Wayland clients cannot position themselves.
            let _ = window.set_fullscreen(true);
        }
        match (&active.place, app.cursor_position()) {
            // Enter must reach the box, wherever the mouse is.
            (Some((host, _)), _) => host == window.label(),
            (None, Ok(p)) => frame.display.contains(p.x, p.y),
            (None, Err(_)) => frame.display.primary,
        }
    };
    let _ = window.show();
    // Showing the window resets its style, so this has to come after it.
    #[cfg(windows)]
    if let Ok(handle) = window.hwnd() {
        capture::mark_as_overlay(handle.0 as isize);
    }
    if focus || app.webview_windows().len() == 2 {
        focus_overlay(window);
    }
}

/// The window can be in front while the page in it does not have the keyboard: showing it
/// already activates it, and focusing a window that is in front does nothing.
pub fn focus_overlay(window: &WebviewWindow) {
    #[cfg(windows)]
    if let Ok(handle) = window.hwnd() {
        capture::bring_to_front(handle.0 as isize);
    }
    let _ = window.set_focus();
    let webview: &tauri::Webview = window.as_ref();
    let _ = webview.set_focus();
}

#[derive(Serialize)]
pub struct Targets {
    rects: Vec<Rect>,
    source: capture::Source,
}

/// What a click at this pixel of an overlay's frame could select: the window
/// there and the nested parts of it, from large to small.
pub fn targets(app: &AppHandle, label: &str, x: u32, y: u32) -> Option<Targets> {
    let (display, x, y, window) = {
        let sessions = &app.state::<AppState>().sessions;
        let active = sessions.active.lock().unwrap();
        let active = active.as_ref()?;
        let (_, frame) = active.frames.iter().find(|(l, _)| l == label)?;
        let display = frame.display.clone();
        let (x, y) = (display.x + x as i32, display.y + y as i32);
        let window = active.windows.iter().find(|w| w.area.contains(x, y))?;
        (display, x, y, window.clone())
    };
    let mut areas = vec![window.area];
    areas.extend(capture::parts_at(window.handle, x, y));
    Some(Targets {
        rects: nested(&areas, &display),
        source: capture::source(&window),
    })
}

/// Clip each area to the one around it and to the display, and leave out
/// repeated and tiny ones.
fn nested(areas: &[Area], display: &Display) -> Vec<Rect> {
    const SMALLEST: u32 = 12;
    let mut outer = Area {
        left: display.x,
        top: display.y,
        right: display.x + display.width as i32,
        bottom: display.y + display.height as i32,
    };
    let mut rects: Vec<Rect> = Vec::new();
    for area in areas {
        let area = area.within(&outer);
        if area.is_empty() {
            break;
        }
        outer = area;
        let rect = Rect {
            x: (area.left - display.x) as u32,
            y: (area.top - display.y) as u32,
            width: (area.right - area.left) as u32,
            height: (area.bottom - area.top) as u32,
        };
        if rect.width >= SMALLEST && rect.height >= SMALLEST && rects.last() != Some(&rect) {
            rects.push(rect);
        }
    }
    rects
}

pub fn finish(app: &AppHandle, label: &str, rect: Rect) -> AppResult<()> {
    let (mode, display, image) = {
        let sessions = &app.state::<AppState>().sessions;
        let active = sessions.active.lock().unwrap();
        let (mode, frame) = active
            .iter()
            .flat_map(|a| a.frames.iter().map(|(l, f)| (a.mode, l, f)))
            .find(|(_, l, _)| *l == label)
            .map(|(mode, _, f)| (mode, f))
            .ok_or_else(|| AppError::Capture("This capture has ended.".into()))?;
        (mode, frame.display.clone(), crop(&frame.image, rect)?)
    };
    if mode == Mode::Video {
        // A part that is too small keeps the selection open, with the reason.
        recorder::start(app, display, rect)?;
        close(app);
        return Ok(());
    }
    if mode == Mode::Same {
        // Not worth an error: the next box then starts somewhere else.
        let _ = settings::store_area(
            app,
            &LastArea {
                display: bounds(&display),
                rect,
            },
        );
    }
    close(app);
    save_and_open(app, image);
    Ok(())
}

pub fn cancel(app: &AppHandle) {
    if close(app) {
        show_main(app);
    }
}

/// End the session. Returns whether the main window was visible before it.
fn close(app: &AppHandle) -> bool {
    let ended = app
        .state::<AppState>()
        .sessions
        .active
        .lock()
        .unwrap()
        .take();
    for (label, window) in app.webview_windows() {
        if label.starts_with(OVERLAY_PREFIX) {
            let _ = window.destroy();
        }
    }
    ended.is_some_and(|a| a.restore_main)
}

/// Save without asking and copy, then show the result in the editor. If saving
/// fails the capture still opens, marked as unsaved.
fn save_and_open(app: &AppHandle, image: RgbaImage) {
    let state = app.state::<AppState>();
    let (saved, copied) = output::keep(&image, commands::save_folder(app), &state.clipboard);
    let (path, error) = match saved {
        Ok(path) => (Some(path), None),
        Err(error) => (None, Some(error)),
    };
    *state.sessions.latest.lock().unwrap() = Some((image, path));
    show_main(app);
    let _ = app.emit_to(MAIN, "capture-ready", copied.err());
    if let Some(error) = error {
        fail(app, &error);
    }
}

fn fail(app: &AppHandle, error: &AppError) {
    show_main(app);
    let _ = app.emit_to(MAIN, "app-error", error);
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN)
}

/// On macOS the Dock and the menu bar show Snipix only while its window is open.
/// The taskbars of Windows and Linux do this by themselves.
pub fn show_in_dock(app: &AppHandle, visible: bool) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(if visible {
        tauri::ActivationPolicy::Regular
    } else {
        tauri::ActivationPolicy::Accessory
    });
    #[cfg(not(target_os = "macos"))]
    let _ = (app, visible);
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let tray_only = app.state::<AppState>().settings.lock().unwrap().tray_only;
        show_in_dock(app, !tray_only);
        let _ = window.set_skip_taskbar(tray_only);
        // A minimized window would have no place to come back from.
        let _ = window.set_minimizable(!tray_only);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn crop(image: &RgbaImage, rect: Rect) -> AppResult<RgbaImage> {
    let fits = |start: u32, length: u32, limit: u32| {
        length > 0 && start.checked_add(length).is_some_and(|end| end <= limit)
    };
    if !fits(rect.x, rect.width, image.width()) || !fits(rect.y, rect.height, image.height()) {
        return Err(AppError::Invalid(
            "The selection is outside the display.".into(),
        ));
    }
    Ok(imageops::crop_imm(image, rect.x, rect.y, rect.width, rect.height).to_image())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crop_keeps_exact_pixel_offsets() {
        let image = RgbaImage::from_fn(20, 10, |x, y| image::Rgba([x as u8, y as u8, 0, 255]));
        let out = crop(
            &image,
            Rect {
                x: 7,
                y: 3,
                width: 13,
                height: 7,
            },
        )
        .unwrap();
        assert_eq!(out.dimensions(), (13, 7));
        assert_eq!(out.get_pixel(0, 0).0, [7, 3, 0, 255]);
        assert_eq!(out.get_pixel(12, 6).0, [19, 9, 0, 255]);
    }

    #[test]
    fn crop_rejects_out_of_bounds() {
        let image = RgbaImage::new(20, 10);
        for (x, y, width, height) in [
            (0, 0, 21, 1),
            (20, 0, 1, 1),
            (0, 0, 0, 1),
            (u32::MAX, 0, 2, 1),
        ] {
            assert!(crop(
                &image,
                Rect {
                    x,
                    y,
                    width,
                    height
                }
            )
            .is_err());
        }
    }

    #[test]
    fn the_box_returns_to_its_display() {
        let display = |x, width, height| Display {
            name: String::new(),
            x,
            y: 0,
            width,
            height,
            scale: 1.0,
            primary: false,
        };
        let rect = |x, y, width, height| Rect {
            x,
            y,
            width,
            height,
        };
        let (left, right) = (display(0, 3840, 2160), display(3840, 1000, 500));
        let last = LastArea {
            display: (0, 0, 3840, 2160),
            rect: rect(1500, 100, 1600, 900),
        };
        assert_eq!(box_place(&[&right, &left], None, 0), (0, None));
        assert_eq!(
            box_place(&[&right, &left], Some(last), 0),
            (1, Some(last.rect))
        );
        // Its display is gone.
        assert_eq!(
            box_place(&[&right], Some(last), 0),
            (0, Some(rect(0, 0, 1000, 500)))
        );
    }

    #[test]
    fn window_parts_are_clipped_to_the_display() {
        let display = Display {
            name: String::new(),
            x: -100,
            y: 0,
            width: 100,
            height: 80,
            scale: 1.0,
            primary: false,
        };
        let area = |left, top, right, bottom| Area {
            left,
            top,
            right,
            bottom,
        };
        let areas = [
            area(-120, -10, 50, 60), // window reaching over two edges
            area(-120, -10, 50, 60), // same again
            area(-90, 10, -40, 90),  // reaches out of the window
            area(-80, 20, -75, 25),  // tiny
        ];
        let rect = |x, y, width, height| Rect {
            x,
            y,
            width,
            height,
        };
        assert_eq!(
            nested(&areas, &display),
            [rect(0, 0, 100, 60), rect(10, 10, 50, 50)]
        );
    }

    #[test]
    fn display_lookup_handles_negative_origins() {
        let left = Display {
            name: String::new(),
            x: -1920,
            y: -200,
            width: 1920,
            height: 1080,
            scale: 1.0,
            primary: false,
        };
        assert!(left.contains(-1920.0, -200.0));
        assert!(left.contains(-1.0, 0.0));
        assert!(!left.contains(0.0, 0.0));
    }
}
