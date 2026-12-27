//! Screen capture behind one small interface. Platform differences are
//! reported through `Capabilities` rather than hidden.

#[cfg(windows)]
mod cursor_windows;
#[cfg(target_os = "macos")]
mod permission_macos;
mod xcap_provider;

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
}
