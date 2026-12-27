//! Reads text in a picture with the recognizer built into Windows. It works
//! offline; other systems have no counterpart here yet.

use image::RgbaImage;
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct Language {
    pub tag: String,
    pub name: String,
}

/// A word and its place in the picture, in pixels.
#[derive(Debug, Serialize)]
pub struct Word {
    pub text: String,
    pub line: usize,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[cfg(not(windows))]
pub fn languages() -> Vec<Language> {
    Vec::new()
}

#[cfg(not(windows))]
pub fn read(_: &RgbaImage, _: &str) -> Result<Vec<Vec<Word>>, String> {
    Err("Copying text is only available on Windows.".into())
}

#[cfg(windows)]
pub use on_windows::{languages, read};

#[cfg(windows)]
mod on_windows {
    use std::thread;

    use super::*;
    use image::{
        imageops::{resize, FilterType},
        GrayImage, Luma,
    };
    use windows::{
        core::{Result, HSTRING},
        Foundation::Rect,
        Globalization::Language as WindowsLanguage,
        Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
        Media::Ocr::OcrEngine,
        Storage::Streams::DataWriter,
        Win32::Foundation::E_FAIL,
    };

    /// Installed languages, the one Windows itself would use first.
    pub fn languages() -> Vec<Language> {
        let preferred = OcrEngine::TryCreateFromUserProfileLanguages()
            .and_then(|engine| engine.RecognizerLanguage()?.LanguageTag());
        let Ok(installed) = OcrEngine::AvailableRecognizerLanguages() else {
            return Vec::new();
        };
        let mut languages: Vec<_> = installed
            .into_iter()
            .filter_map(|language| {
                Some(Language {
                    tag: language.LanguageTag().ok()?.to_string_lossy(),
                    name: language.DisplayName().ok()?.to_string_lossy(),
                })
            })
            .collect();
        languages.sort_by_key(|l| !preferred.as_ref().is_ok_and(|tag| *tag == l.tag.as_str()));
        languages
    }

    /// The recognizer misses lone digits and decimal signs at some sizes and finds
    /// them at others. The first one is the most reliable for everything else.
    const SCALES: [f64; 4] = [2.0, 1.5, 2.5, 3.0];
    /// Pictures with more pixels are read at two sizes only, to save time.
    const LARGE: u64 = 4_000_000;
    /// Helps with text that touches the edge.
    const MARGIN: u32 = 16;

    /// One result for each size the picture was read at.
    pub fn read(image: &RgbaImage, language: &str) -> std::result::Result<Vec<Vec<Word>>, String> {
        recognize(image, language).map_err(|e| e.message().to_string())
    }

    fn recognize(image: &RgbaImage, language: &str) -> Result<Vec<Vec<Word>>> {
        let language = WindowsLanguage::CreateLanguage(&HSTRING::from(language))?;
        let longest = f64::from(image.width().max(image.height()));
        let limit = f64::from(OcrEngine::MaxImageDimension()? - 2 * MARGIN) / longest;
        let mut scales = SCALES.map(|scale| scale.min(limit)).to_vec();
        scales.dedup();
        if u64::from(image.width()) * u64::from(image.height()) > LARGE {
            scales.truncate(2);
        }
        let gray = to_gray(image);
        thread::scope(|scope| {
            let readings: Vec<_> = scales
                .into_iter()
                .map(|scale| {
                    scope.spawn({
                        let (language, gray) = (&language, &gray);
                        move || recognize_at(language, gray, scale)
                    })
                })
                .collect();
            readings
                .into_iter()
                .map(|reading| reading.join().unwrap_or_else(|_| Err(E_FAIL.into())))
                .collect()
        })
    }

    fn recognize_at(language: &WindowsLanguage, gray: &GrayImage, scale: f64) -> Result<Vec<Word>> {
        // One engine can only read one picture at a time.
        let engine = OcrEngine::TryCreateFromLanguage(language)?;
        let gray = enlarge(gray, scale);
        let writer = DataWriter::new()?;
        writer.WriteBytes(gray.as_raw())?;
        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
            &writer.DetachBuffer()?,
            BitmapPixelFormat::Gray8,
            gray.width() as i32,
            gray.height() as i32,
        )?;
        let result = engine.RecognizeAsync(&bitmap)?.join()?;
        // Boxes are given as if the picture had been turned to make the text
        // straight, sometimes by mistake. Turn them back around its center.
        let angle = result
            .TextAngle()
            .and_then(|angle| angle.Value())
            .unwrap_or(0.0);
        let (sin, cos) = (angle.to_radians() as f32).sin_cos();
        let center = (gray.width() as f32 / 2.0, gray.height() as f32 / 2.0);
        let place = |area: Rect| {
            let x = area.X + area.Width / 2.0 - center.0;
            let y = area.Y + area.Height / 2.0 - center.1;
            (
                center.0 + x * cos - y * sin - area.Width / 2.0,
                center.1 + x * sin + y * cos - area.Height / 2.0,
            )
        };
        let mut words = Vec::new();
        for (number, line) in result.Lines()?.into_iter().enumerate() {
            for word in line.Words()? {
                let area = word.BoundingRect()?;
                let (x, y) = place(area);
                words.push(Word {
                    text: word.Text()?.to_string_lossy(),
                    line: number,
                    x: (x - MARGIN as f32) / scale as f32,
                    y: (y - MARGIN as f32) / scale as f32,
                    width: area.Width / scale as f32,
                    height: area.Height / scale as f32,
                });
            }
        }
        Ok(words)
    }

    /// Transparent parts become white.
    fn to_gray(image: &RgbaImage) -> GrayImage {
        GrayImage::from_fn(image.width(), image.height(), |x, y| {
            let [r, g, b, a] = image.get_pixel(x, y).0.map(u32::from);
            let luma = (299 * r + 587 * g + 114 * b) / 1000;
            Luma([((luma * a + 255 * (255 - a)) / 255) as u8])
        })
    }

    /// Letters on a screen are smaller than the recognizer likes.
    fn enlarge(gray: &GrayImage, scale: f64) -> GrayImage {
        let size = |length: u32| ((f64::from(length) * scale) as u32).max(1);
        let (width, height) = (size(gray.width()), size(gray.height()));
        let scaled = resize(gray, width, height, FilterType::CatmullRom);
        GrayImage::from_fn(width + 2 * MARGIN, height + 2 * MARGIN, |x, y| {
            let inside = |v: u32, length: u32| v.saturating_sub(MARGIN).min(length - 1);
            *scaled.get_pixel(inside(x, width), inside(y, height))
        })
    }
}
