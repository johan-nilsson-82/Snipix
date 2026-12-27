//! Clipboard and PNG output, plus the raw pixel format used over IPC.

use std::{borrow::Cow, fs, io::Cursor, path::Path, sync::Mutex};

use arboard::{Clipboard, ImageData};
use image::{ImageFormat, RgbaImage};

use crate::error::{AppError, AppResult};

/// Kept alive for the whole session: on Linux the clipboard contents vanish
/// when their owner is dropped.
#[derive(Default)]
pub struct ClipboardState(Mutex<Option<Clipboard>>);

impl ClipboardState {
    fn with<T>(
        &self,
        run: impl FnOnce(&mut Clipboard) -> Result<T, arboard::Error>,
    ) -> AppResult<T> {
        let mut slot = self.0.lock().unwrap();
        if slot.is_none() {
            *slot =
                Some(Clipboard::new().map_err(|e| {
                    AppError::Clipboard(format!("The clipboard is unavailable: {e}"))
                })?);
        }
        run(slot.as_mut().unwrap()).map_err(|e| match e {
            arboard::Error::ContentNotAvailable => {
                AppError::Clipboard("There is no image on the clipboard.".into())
            }
            e => AppError::Clipboard(format!("The clipboard could not be used: {e}")),
        })
    }

    pub fn write(&self, image: &RgbaImage) -> AppResult<()> {
        self.with(|clipboard| {
            clipboard.set_image(ImageData {
                width: image.width() as usize,
                height: image.height() as usize,
                bytes: Cow::Borrowed(image.as_raw()),
            })
        })
    }

    pub fn read(&self) -> AppResult<RgbaImage> {
        let data = self.with(|clipboard| clipboard.get_image())?;
        RgbaImage::from_raw(
            data.width as u32,
            data.height as u32,
            data.bytes.into_owned(),
        )
        .ok_or_else(|| AppError::Clipboard("The clipboard image is damaged.".into()))
    }
}

pub fn write_png(image: &RgbaImage, path: &Path) -> AppResult<()> {
    let mut png = Cursor::new(Vec::new());
    image
        .write_to(&mut png, ImageFormat::Png)
        .map_err(|e| AppError::File(format!("The image could not be encoded: {e}")))?;
    fs::write(path, png.into_inner())
        .map_err(|e| AppError::File(format!("Could not save {}: {e}", path.display())))
}

/// First free name of the form `Snipix 1.png`, so saving never suggests
/// overwriting an earlier screenshot.
pub fn unused_name(folder: Option<&Path>) -> String {
    (1..)
        .map(|n| format!("Snipix {n}.png"))
        .find(|name| !folder.is_some_and(|f| f.join(name).exists()))
        .unwrap()
}

/// Width and height as little-endian u32, followed by RGBA rows.
pub fn pack(image: &RgbaImage) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(8 + image.as_raw().len());
    bytes.extend(image.width().to_le_bytes());
    bytes.extend(image.height().to_le_bytes());
    bytes.extend(image.as_raw());
    bytes
}

pub fn unpack(bytes: &[u8]) -> AppResult<RgbaImage> {
    let invalid = || AppError::Invalid("Malformed image data.".into());
    let (header, pixels) = bytes.split_at_checked(8).ok_or_else(invalid)?;
    let width = u32::from_le_bytes(header[..4].try_into().unwrap());
    let height = u32::from_le_bytes(header[4..].try_into().unwrap());
    let expected = width as u64 * height as u64 * 4;
    if width == 0 || height == 0 || expected != pixels.len() as u64 {
        return Err(invalid());
    }
    RgbaImage::from_raw(width, height, pixels.to_vec()).ok_or_else(invalid)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> RgbaImage {
        RgbaImage::from_fn(3, 2, |x, y| {
            image::Rgba([x as u8, y as u8, 7, 255 - x as u8])
        })
    }

    #[test]
    fn pack_round_trips() {
        assert_eq!(unpack(&pack(&sample())).unwrap(), sample());
    }

    #[test]
    fn suggested_names_skip_existing_files() {
        let dir = std::env::temp_dir().join(format!("snipix-names-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(unused_name(Some(&dir)), "Snipix 1.png");
        write_png(&sample(), &dir.join("Snipix 1.png")).unwrap();
        assert_eq!(unused_name(Some(&dir)), "Snipix 2.png");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn unpack_rejects_bad_sizes() {
        let mut bytes = pack(&sample());
        bytes.pop();
        assert!(unpack(&bytes).is_err());
        assert!(unpack(&[0; 8]).is_err());
        assert!(unpack(&[1, 2]).is_err());
    }

    #[test]
    fn png_keeps_exact_pixels_and_alpha() {
        let path = std::env::temp_dir().join(format!("snipix-test-{}.png", std::process::id()));
        write_png(&sample(), &path).unwrap();
        let bytes = fs::read(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(
            image::load_from_memory(&bytes).unwrap().into_rgba8(),
            sample()
        );
    }
}
