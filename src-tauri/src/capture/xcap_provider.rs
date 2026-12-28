use image::RgbaImage;
use xcap::{Monitor, XCapError};

use super::{Capabilities, CaptureProvider, Display, Frame};
use crate::error::{AppError, AppResult};

pub struct XcapProvider;

fn is_wayland() -> bool {
    cfg!(target_os = "linux")
        && (std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE").is_ok_and(|v| v == "wayland"))
}

impl CaptureProvider for XcapProvider {
    fn capabilities(&self) -> Capabilities {
        let wayland = is_wayland();
        Capabilities {
            os: std::env::consts::OS,
            wayland,
            global_shortcut: !wayland,
            cursor: cfg!(windows),
            video: cfg!(windows),
            verified: cfg!(windows),
            note: if wayland {
                Some("Wayland: the desktop may ask for permission on each capture. Global shortcuts are unavailable; bind a system shortcut or use the tray menu.")
            } else if cfg!(target_os = "macos") {
                Some("macOS: allow Snipix under System Settings > Privacy & Security > Screen Recording, then restart it.")
            } else {
                None
            },
        }
    }

    fn ensure_permission(&self) -> AppResult<()> {
        #[cfg(target_os = "macos")]
        if !super::permission_macos::request() {
            return Err(AppError::PermissionDenied(
                "Screen recording is not allowed. Enable Snipix under System Settings > Privacy & Security > Screen Recording, then restart it.".into(),
            ));
        }
        Ok(())
    }

    fn capture_displays(&self, include_cursor: bool) -> AppResult<Vec<Frame>> {
        let monitors = Monitor::all().map_err(capture_error)?;
        if monitors.is_empty() {
            return Err(AppError::Capture("No displays were found.".into()));
        }
        monitors
            .iter()
            .map(|monitor| capture(monitor, include_cursor).map_err(capture_error))
            .collect()
    }

    fn capture_display(&self, x: i32, y: i32, include_cursor: bool) -> AppResult<Frame> {
        Monitor::from_point(x, y)
            .and_then(|monitor| capture(&monitor, include_cursor))
            .map_err(capture_error)
    }
}

#[cfg(windows)]
fn picture(monitor: &Monitor) -> Result<RgbaImage, XCapError> {
    let (x, y) = (monitor.x()?, monitor.y()?);
    crate::video_windows::picture((x, y), monitor.width()?, monitor.height()?)
        .or_else(|_| monitor.capture_image())
}

#[cfg(not(windows))]
fn picture(monitor: &Monitor) -> Result<RgbaImage, XCapError> {
    monitor.capture_image()
}

fn capture(monitor: &Monitor, include_cursor: bool) -> Result<Frame, XCapError> {
    let mut image = picture(monitor)?;
    // A desktop frame is opaque; some backends leave the alpha byte undefined.
    for pixel in image.pixels_mut() {
        pixel.0[3] = 255;
    }
    let display = Display {
        name: monitor
            .friendly_name()
            .or_else(|_| monitor.name())
            .unwrap_or_default(),
        x: monitor.x()?,
        y: monitor.y()?,
        width: monitor.width()?,
        height: monitor.height()?,
        scale: monitor.scale_factor().unwrap_or(1.0),
        primary: monitor.is_primary().unwrap_or(false),
    };
    #[cfg(windows)]
    if include_cursor {
        super::cursor_windows::draw(&mut image, display.x, display.y);
    }
    #[cfg(not(windows))]
    let _ = include_cursor;
    Ok(Frame { display, image })
}

fn capture_error(error: XCapError) -> AppError {
    let hint = if is_wayland() {
        " Check that xdg-desktop-portal is running and that you allowed the request."
    } else {
        ""
    };
    AppError::Capture(format!("The screen could not be captured: {error}.{hint}"))
}
