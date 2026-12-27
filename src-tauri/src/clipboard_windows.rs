//! Puts an image on the Windows clipboard in two forms: PNG for programs that
//! support transparency, and a plain bitmap on white for all others. Without
//! the second one they would show transparent parts and shadows as black.

use std::{thread::sleep, time::Duration};

use image::RgbaImage;
use windows::{
    core::{w, Result},
    Win32::{
        Foundation::{GlobalFree, HANDLE},
        System::{
            DataExchange::{
                CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW,
                SetClipboardData,
            },
            Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
        },
    },
};

const CF_DIB: u32 = 8;

struct OpenedClipboard;

impl OpenedClipboard {
    /// Another program may hold the clipboard for a moment.
    fn new() -> Result<Self> {
        let mut attempts = 0;
        loop {
            match unsafe { OpenClipboard(None) } {
                Ok(()) => return Ok(Self),
                Err(e) if attempts == 20 => return Err(e),
                Err(_) => sleep(Duration::from_millis(10)),
            }
            attempts += 1;
        }
    }

    fn set(&self, format: u32, bytes: &[u8]) -> Result<()> {
        unsafe {
            let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len())?;
            let target = GlobalLock(memory);
            if target.is_null() {
                let error = windows::core::Error::from_thread();
                let _ = GlobalFree(Some(memory));
                return Err(error);
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), target.cast(), bytes.len());
            let _ = GlobalUnlock(memory);
            // On success the memory belongs to the system.
            if let Err(e) = SetClipboardData(format, Some(HANDLE(memory.0))) {
                let _ = GlobalFree(Some(memory));
                return Err(e);
            }
        }
        Ok(())
    }
}

impl Drop for OpenedClipboard {
    fn drop(&mut self) {
        let _ = unsafe { CloseClipboard() };
    }
}

pub fn write(image: &RgbaImage, png: &[u8]) -> Result<()> {
    let bitmap = bitmap_on_white(image);
    let png_format = unsafe { RegisterClipboardFormatW(w!("PNG")) };
    let clipboard = OpenedClipboard::new()?;
    unsafe { EmptyClipboard()? };
    // Programs often take the first format they know, so the best one is first.
    if png_format != 0 {
        clipboard.set(png_format, png)?;
    }
    clipboard.set(CF_DIB, &bitmap)
}

/// BITMAPINFOHEADER and 24-bit BGR rows, bottom row first, padded to 4 bytes.
fn bitmap_on_white(image: &RgbaImage) -> Vec<u8> {
    let (width, height) = image.dimensions();
    let padding = (4 - (width as usize * 3) % 4) % 4;
    let size = (width as usize * 3 + padding) * height as usize;
    let mut out = Vec::with_capacity(40 + size);
    out.extend(40u32.to_le_bytes());
    out.extend(width.to_le_bytes());
    out.extend(height.to_le_bytes());
    out.extend(1u16.to_le_bytes()); // planes
    out.extend(24u16.to_le_bytes()); // bits per pixel
    out.extend(0u32.to_le_bytes()); // uncompressed
    out.extend((size as u32).to_le_bytes());
    out.extend([0; 16]); // resolution and palette: unused
    for row in image.rows().rev() {
        for pixel in row {
            let [r, g, b, a] = pixel.0.map(u32::from);
            let on_white = |c: u32| ((c * a + 255 * (255 - a) + 127) / 255) as u8;
            out.extend([on_white(b), on_white(g), on_white(r)]);
        }
        out.extend(std::iter::repeat_n(0, padding));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transparent_parts_become_white() {
        let mut image = RgbaImage::new(1, 2);
        image.put_pixel(0, 0, image::Rgba([10, 20, 30, 255]));
        image.put_pixel(0, 1, image::Rgba([0, 0, 0, 51]));
        let dib = bitmap_on_white(&image);
        // Bottom row first: 20% black on white, then the opaque pixel as BGR.
        assert_eq!(dib[40..], [204, 204, 204, 0, 30, 20, 10, 0]);
        assert_eq!(bitmap_on_white(&RgbaImage::new(1, 1))[40..43], [255; 3]);
    }
}
