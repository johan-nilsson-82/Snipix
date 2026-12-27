//! Screen capture on Windows omits the mouse pointer; this draws it on top.

use std::mem::size_of;

use image::RgbaImage;
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, SelectObject,
    BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
};
use windows::Win32::UI::WindowsAndMessaging::{
    DrawIconEx, GetCursorInfo, GetIconInfo, CURSORINFO, CURSOR_SHOWING, DI_NORMAL, HICON, ICONINFO,
};

/// Larger than any standard pointer, including enlarged accessibility ones.
const TILE: i32 = 256;

/// Best effort: on any failure the image is left without a pointer.
pub fn draw(image: &mut RgbaImage, origin_x: i32, origin_y: i32) {
    unsafe {
        let mut info = CURSORINFO {
            cbSize: size_of::<CURSORINFO>() as u32,
            ..Default::default()
        };
        if GetCursorInfo(&mut info).is_err() || info.flags != CURSOR_SHOWING {
            return;
        }
        let icon = HICON(info.hCursor.0);
        let mut icon_info = ICONINFO::default();
        if GetIconInfo(icon, &mut icon_info).is_err() {
            return;
        }
        let _ = DeleteObject(icon_info.hbmMask.into());
        let _ = DeleteObject(icon_info.hbmColor.into());

        let left = info.ptScreenPos.x - icon_info.xHotspot as i32 - origin_x;
        let top = info.ptScreenPos.y - icon_info.yHotspot as i32 - origin_y;
        let (width, height) = (image.width() as i32, image.height() as i32);
        if left >= width || top >= height || left + TILE <= 0 || top + TILE <= 0 {
            return;
        }

        let header = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: TILE,
                biHeight: -TILE, // negative: rows run top to bottom
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let dc = CreateCompatibleDC(None);
        let mut bits = std::ptr::null_mut();
        let Ok(bitmap) = CreateDIBSection(Some(dc), &header, DIB_RGB_COLORS, &mut bits, None, 0)
        else {
            let _ = DeleteDC(dc);
            return;
        };
        let previous = SelectObject(dc, bitmap.into());
        let tile = std::slice::from_raw_parts_mut(bits as *mut u8, (TILE * TILE * 4) as usize);

        // Blend against the real background, then copy the result back.
        let on_image = |x: i32, y: i32| {
            let (x, y) = (left + x, top + y);
            (x >= 0 && y >= 0 && x < width && y < height).then_some((x as u32, y as u32))
        };
        for y in 0..TILE {
            for x in 0..TILE {
                if let Some((ix, iy)) = on_image(x, y) {
                    let [r, g, b, _] = image.get_pixel(ix, iy).0;
                    let at = ((y * TILE + x) * 4) as usize;
                    tile[at..at + 4].copy_from_slice(&[b, g, r, 255]);
                }
            }
        }
        if DrawIconEx(dc, 0, 0, icon, 0, 0, 0, None, DI_NORMAL).is_ok() {
            let _ = GdiFlush();
            for y in 0..TILE {
                for x in 0..TILE {
                    if let Some((ix, iy)) = on_image(x, y) {
                        let at = ((y * TILE + x) * 4) as usize;
                        image.get_pixel_mut(ix, iy).0 = [tile[at + 2], tile[at + 1], tile[at], 255];
                    }
                }
            }
        }
        SelectObject(dc, previous);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(dc);
    }
}
