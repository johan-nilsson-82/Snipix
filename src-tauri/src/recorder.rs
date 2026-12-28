//! One video recording from start to finish, with a frame around the recorded
//! part and a small bar to stop it. Neither of them appears in the video.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::{
    capture::{Area, Display},
    commands,
    error::{AppError, AppResult},
    output::{self, Kind},
    session::{self, Rect},
    AppState, MAIN,
};

const WINDOW_PREFIX: &str = "recorder-";
/// Thickness of the frame, in physical pixels, outside the recorded part.
const FRAME: i32 = 4;
/// Time for the selection to disappear from the screen.
const SETTLE: Duration = Duration::from_millis(300);
/// Encoders cannot handle much less.
const SMALLEST: u32 = 64;

struct Active {
    id: u64,
    path: PathBuf,
    stop: Arc<AtomicBool>,
    since: Option<Instant>,
    thread: Option<JoinHandle<()>>,
}

static NEXT_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
pub struct Recorder(Mutex<Option<Active>>);

impl Recorder {
    /// File being written, which is not playable yet.
    pub fn path(&self) -> Option<PathBuf> {
        self.0.lock().unwrap().as_ref().map(|a| a.path.clone())
    }

    fn is_current(&self, id: u64) -> bool {
        self.0.lock().unwrap().as_ref().is_some_and(|a| a.id == id)
    }

    pub fn elapsed(&self) -> Duration {
        let active = self.0.lock().unwrap();
        active
            .as_ref()
            .and_then(|a| a.since)
            .map_or(Duration::ZERO, |since| since.elapsed())
    }

    /// Returns whether there was something to stop.
    pub fn stop(&self) -> bool {
        let active = self.0.lock().unwrap();
        if let Some(active) = active.as_ref() {
            active.stop.store(true, Ordering::Relaxed);
        }
        active.is_some()
    }

    /// Before quitting: a video that is not finished cannot be played.
    pub fn stop_and_wait(&self) {
        self.stop();
        let thread = self
            .0
            .lock()
            .unwrap()
            .as_mut()
            .and_then(|a| a.thread.take());
        if let Some(thread) = thread {
            let _ = thread.join();
        }
    }
}

/// Record a part of a display, given in its own pixels.
pub fn start(app: &AppHandle, display: Display, rect: Rect) -> AppResult<()> {
    if rect.width < SMALLEST || rect.height < SMALLEST {
        return Err(AppError::Invalid(format!(
            "A video has to be at least {SMALLEST} × {SMALLEST} pixels."
        )));
    }
    let recorder = &app.state::<AppState>().recorder;
    let mut active = recorder.0.lock().unwrap();
    if active.is_some() {
        return Err(AppError::Capture("A recording is already running.".into()));
    }
    let (_, path) = output::reserve(&commands::save_folder(app)?, Kind::Video)?;
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let stop = Arc::new(AtomicBool::new(false));
    let thread = thread::spawn({
        let (app, path, stop) = (app.clone(), path.clone(), stop.clone());
        move || run(&app, id, &display, rect, &path, &stop)
    });
    *active = Some(Active {
        id,
        path,
        stop,
        since: None,
        thread: Some(thread),
    });
    Ok(())
}

fn run(app: &AppHandle, id: u64, display: &Display, rect: Rect, path: &Path, stop: &AtomicBool) {
    thread::sleep(SETTLE);
    let started = || {
        if let Some(active) = app.state::<AppState>().recorder.0.lock().unwrap().as_mut() {
            active.since = Some(Instant::now());
        }
        // Opening windows takes a moment, which the video should not wait for.
        let (app, display) = (app.clone(), display.clone());
        thread::spawn(move || {
            if let Err(e) = open_windows(&app, id, &display, rect) {
                // Nobody could see that it runs, or stop it with the mouse.
                if !app.state::<AppState>().recorder.is_current(id) {
                    return;
                }
                app.state::<AppState>().recorder.stop();
                let error = AppError::Capture(format!("The recording bar failed to open: {e}"));
                let _ = app.emit_to(MAIN, "app-error", error);
            }
        });
    };
    let result = record(display, rect, path, stop, started);
    *app.state::<AppState>().recorder.0.lock().unwrap() = None;
    close_windows(app, id);
    session::show_main(app);
    match result {
        Ok(()) => {
            let _ = app.emit_to(MAIN, "video-ready", path);
        }
        Err(message) => {
            let _ = fs::remove_file(path);
            let error = AppError::Capture(format!("The video could not be recorded: {message}"));
            let _ = app.emit_to(MAIN, "app-error", error);
        }
    }
}

#[cfg(windows)]
fn record(
    display: &Display,
    rect: Rect,
    path: &Path,
    stop: &AtomicBool,
    started: impl FnOnce(),
) -> Result<(), String> {
    let source = crate::video_windows::Source {
        screen: (display.x + rect.x as i32, display.y + rect.y as i32),
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
    };
    crate::video_windows::record(&source, path, stop, started)
}

#[cfg(not(windows))]
fn record(_: &Display, _: Rect, _: &Path, _: &AtomicBool, _: impl FnOnce()) -> Result<(), String> {
    Err("Recording is only available on Windows.".into())
}

fn open_windows(app: &AppHandle, id: u64, display: &Display, rect: Rect) -> tauri::Result<()> {
    let part = Area {
        left: display.x + rect.x as i32,
        top: display.y + rect.y as i32,
        right: display.x + (rect.x + rect.width) as i32,
        bottom: display.y + (rect.y + rect.height) as i32,
    };
    let frame = Area {
        left: part.left - FRAME,
        top: part.top - FRAME,
        right: part.right + FRAME,
        bottom: part.bottom + FRAME,
    };
    let border = window(app, &format!("frame-{id}"), true)?;
    border.set_ignore_cursor_events(true)?;
    show(&border, frame)?;

    let bar = window(app, &format!("bar-{id}"), false)?;
    show(&bar, bar_area(&part, display))?;
    // The recording may have ended while these were opening.
    if !app.state::<AppState>().recorder.is_current(id) {
        close_windows(app, id);
    }
    Ok(())
}

fn window(app: &AppHandle, name: &str, transparent: bool) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(
        app,
        format!("{WINDOW_PREFIX}{name}"),
        WebviewUrl::App("index.html".into()),
    )
    .title("Snipix recording")
    .decorations(false)
    .shadow(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .focused(false)
    .transparent(transparent)
    .content_protected(true) // leaves the window out of every capture
    .build()
}

fn show(window: &WebviewWindow, area: Area) -> tauri::Result<()> {
    // Twice, because moving to a display with another scale resizes the window.
    for _ in 0..2 {
        window.set_position(tauri::PhysicalPosition::new(area.left, area.top))?;
        window.set_size(tauri::PhysicalSize::new(
            (area.right - area.left) as u32,
            (area.bottom - area.top) as u32,
        ))?;
    }
    window.show()?;
    #[cfg(windows)]
    crate::capture::mark_as_overlay(window.hwnd()?.0 as isize);
    Ok(())
}

/// Below the recorded part, above it, or inside it if neither has room.
fn bar_area(part: &Area, display: &Display) -> Area {
    let size = |length: f32| (length * display.scale).round() as i32;
    let (width, height, gap) = (size(190.0), size(44.0), size(10.0));
    let (right, bottom) = (
        display.x + display.width as i32,
        display.y + display.height as i32,
    );
    let top = if part.bottom + gap + height <= bottom {
        part.bottom + gap
    } else if part.top - gap - height >= display.y {
        part.top - gap - height
    } else {
        part.bottom - gap - height
    };
    let middle = (part.left + part.right - width) / 2;
    let left = middle.min(right - width).max(display.x);
    Area {
        left,
        top,
        right: left + width,
        bottom: top + height,
    }
}

fn close_windows(app: &AppHandle, id: u64) {
    let end = format!("-{id}");
    for (label, window) in app.webview_windows() {
        if label.starts_with(WINDOW_PREFIX) && label.ends_with(&end) {
            let _ = window.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bar_stays_on_the_display() {
        let display = Display {
            name: String::new(),
            x: -1000,
            y: 0,
            width: 1000,
            height: 800,
            scale: 1.0,
            primary: false,
        };
        let bar = |left, top, right, bottom| {
            let part = Area {
                left,
                top,
                right,
                bottom,
            };
            let bar = bar_area(&part, &display);
            assert_eq!((bar.right - bar.left, bar.bottom - bar.top), (190, 44));
            (bar.left, bar.top)
        };
        assert_eq!(bar(-600, 100, -400, 300), (-595, 310));
        assert_eq!(bar(-600, 500, -400, 780), (-595, 446));
        assert_eq!(bar(-1000, 0, 0, 800), (-595, 746));
        assert_eq!(bar(-1000, 100, -900, 200), (-1000, 210));
        assert_eq!(bar(-80, 100, 0, 200), (-190, 210));
    }
}
