//! Reads text in a picture with the recognizer built into Windows. It works
//! offline; other systems have no counterpart here yet.

use image::RgbaImage;
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct Language {
    pub tag: String,
    pub name: String,
}

#[cfg(not(windows))]
pub fn languages() -> Vec<Language> {
    Vec::new()
}

#[cfg(not(windows))]
pub fn read(_: &RgbaImage, _: &str) -> Result<String, String> {
    Err("Copying text is only available on Windows.".into())
}

#[cfg(windows)]
pub use on_windows::{languages, read};

#[cfg(windows)]
mod on_windows {
    use super::*;
    use image::{
        imageops::{resize, FilterType},
        GrayImage, Luma,
    };
    use windows::{
        core::{Result, HSTRING},
        Globalization::Language as WindowsLanguage,
        Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
        Media::Ocr::OcrEngine,
        Storage::Streams::DataWriter,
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

    pub fn read(image: &RgbaImage, language: &str) -> std::result::Result<String, String> {
        recognize(image, language).map_err(|e| e.message().to_string())
    }

    fn recognize(image: &RgbaImage, language: &str) -> Result<String> {
        let language = WindowsLanguage::CreateLanguage(&HSTRING::from(language))?;
        let engine = OcrEngine::TryCreateFromLanguage(&language)?;
        let gray = prepare(image, OcrEngine::MaxImageDimension()?);
        let writer = DataWriter::new()?;
        writer.WriteBytes(gray.as_raw())?;
        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
            &writer.DetachBuffer()?,
            BitmapPixelFormat::Gray8,
            gray.width() as i32,
            gray.height() as i32,
        )?;
        let result = engine.RecognizeAsync(&bitmap)?.join()?;
        let mut lines = Vec::new();
        for line in result.Lines()? {
            lines.push(line.Text()?.to_string_lossy());
        }
        Ok(lines.join("\n"))
    }

    /// Gray on white, and enlarged: letters on a screen are smaller than the
    /// recognizer likes. A margin helps with text that touches the edge.
    fn prepare(image: &RgbaImage, limit: u32) -> GrayImage {
        const MARGIN: u32 = 16;
        let gray = GrayImage::from_fn(image.width(), image.height(), |x, y| {
            let [r, g, b, a] = image.get_pixel(x, y).0.map(u32::from);
            let luma = (299 * r + 587 * g + 114 * b) / 1000;
            Luma([((luma * a + 255 * (255 - a)) / 255) as u8])
        });
        let longest = image.width().max(image.height());
        let scale = f64::min(2.0, f64::from(limit - 2 * MARGIN) / f64::from(longest));
        let size = |length: u32| ((f64::from(length) * scale) as u32).max(1);
        let scaled = resize(
            &gray,
            size(gray.width()),
            size(gray.height()),
            FilterType::CatmullRom,
        );
        let (width, height) = scaled.dimensions();
        GrayImage::from_fn(width + 2 * MARGIN, height + 2 * MARGIN, |x, y| {
            let inside = |v: u32, length: u32| v.saturating_sub(MARGIN).min(length - 1);
            *scaled.get_pixel(inside(x, width), inside(y, height))
        })
    }
}
