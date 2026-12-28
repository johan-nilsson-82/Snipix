//! Screen capture behind one small interface. Platform differences are
//! reported through `Capabilities` rather than hidden.

#[cfg(windows)]
mod cursor_windows;
#[cfg(target_os = "macos")]
mod permission_macos;
#[cfg(windows)]
mod source_windows;
#[cfg(windows)]
mod targets_windows;
mod xcap_provider;

#[cfg(windows)]
pub use source_windows::source;
#[cfg(windows)]
pub use targets_windows::{active_display, bring_to_front, mark_as_overlay, parts_at, windows};
#[cfg(not(windows))]
pub fn windows() -> Vec<Window> {
    Vec::new()
}
#[cfg(not(windows))]
pub fn source(_window: &Window) -> Source {
    Source::default()
}
#[cfg(not(windows))]
pub fn active_display() -> Option<(i32, i32)> {
    None
}
#[cfg(not(windows))]
pub fn parts_at(_window: isize, _x: i32, _y: i32) -> Vec<Area> {
    Vec::new()
}

use image::RgbaImage;
use serde::Serialize;

use crate::error::AppResult;
pub use xcap_provider::XcapProvider;

/// `x`/`y` are in desktop units: physical pixels on Windows and X11, logical
/// points on macOS. The frame's own pixel size is always physical.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Display {
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f32,
    pub primary: bool,
}

impl Display {
    pub fn contains(&self, x: f64, y: f64) -> bool {
        let (left, top) = (self.x as f64, self.y as f64);
        x >= left && y >= top && x < left + self.width as f64 && y < top + self.height as f64
    }
}

/// Rectangle in desktop units; `right` and `bottom` are just outside it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Area {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Area {
    pub fn is_empty(&self) -> bool {
        self.right <= self.left || self.bottom <= self.top
    }

    pub fn contains(&self, x: i32, y: i32) -> bool {
        x >= self.left && x < self.right && y >= self.top && y < self.bottom
    }

    #[cfg(windows)]
    pub fn size(&self) -> i64 {
        i64::from(self.right - self.left) * i64::from(self.bottom - self.top)
    }

    pub fn within(&self, other: &Area) -> Area {
        Area {
            left: self.left.max(other.left),
            top: self.top.max(other.top),
            right: self.right.min(other.right),
            bottom: self.bottom.min(other.bottom),
        }
    }
}

/// A window of another program at the time of the capture.
#[derive(Debug, Clone)]
pub struct Window {
    pub handle: isize,
    pub area: Area,
    #[cfg(windows)]
    pub title: String,
    /// Path of the program, unless Windows does not tell.
    #[cfg(windows)]
    pub program: Option<String>,
}

/// Where a window comes from. Texts are empty if they are not known.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Source {
    pub name: String,
    pub file: String,
    pub title: String,
}

pub struct Frame {
    pub display: Display,
    pub image: RgbaImage,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub os: &'static str,
    pub wayland: bool,
    pub global_shortcut: bool,
    pub cursor: bool,
    /// Whether videos can be recorded.
    pub video: bool,
    /// Whether this platform's capture path has been exercised on real hardware.
    pub verified: bool,
    pub note: Option<&'static str>,
}

pub trait CaptureProvider: Send + Sync {
    fn capabilities(&self) -> Capabilities;
    /// Fails with `PermissionDenied` when the OS would refuse or blank the capture.
    fn ensure_permission(&self) -> AppResult<()>;
    /// Capture every display at its native resolution.
    fn capture_displays(&self, include_cursor: bool) -> AppResult<Vec<Frame>>;
    /// Capture only the display that shows this point.
    fn capture_display(&self, x: i32, y: i32, include_cursor: bool) -> AppResult<Frame>;
}
