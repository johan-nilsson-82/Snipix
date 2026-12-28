//! Clipboard and PNG output, plus the raw pixel format used over IPC.

#[cfg(not(windows))]
use std::borrow::Cow;
use std::{
    cmp::Reverse,
    collections::BTreeSet,
    fs::{self, DirEntry, File},
    io::{Cursor, ErrorKind, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use arboard::Clipboard;
#[cfg(not(windows))]
use arboard::ImageData;
use image::{DynamicImage, ImageFormat, RgbaImage};
use serde::Serialize;

use crate::{
    error::{AppError, AppResult},
    names,
};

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
        self.write_encoded(image, &encode_png(image)?)
    }

    #[cfg(windows)]
    fn write_encoded(&self, image: &RgbaImage, png: &[u8]) -> AppResult<()> {
        crate::clipboard_windows::write(image, png)
            .map_err(|e| AppError::Clipboard(format!("The clipboard could not be used: {e}")))
    }

    #[cfg(not(windows))]
    fn write_encoded(&self, image: &RgbaImage, _png: &[u8]) -> AppResult<()> {
        self.with(|clipboard| {
            clipboard.set_image(ImageData {
                width: image.width() as usize,
                height: image.height() as usize,
                bytes: Cow::Borrowed(image.as_raw()),
            })
        })
    }

    pub fn write_text(&self, text: String) -> AppResult<()> {
        self.with(|clipboard| clipboard.set_text(text))
    }

    pub fn write_files(&self, files: &[PathBuf]) -> AppResult<()> {
        self.with(|clipboard| clipboard.set().file_list(files))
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

fn encode_png(image: &RgbaImage) -> AppResult<Vec<u8>> {
    let mut png = Cursor::new(Vec::new());
    image
        .write_to(&mut png, ImageFormat::Png)
        .map_err(|e| AppError::File(format!("The image could not be encoded: {e}")))?;
    Ok(png.into_inner())
}

fn file_error(path: &Path, error: std::io::Error) -> AppError {
    AppError::File(format!("Could not save {}: {error}", path.display()))
}

/// The Windows sound for a notice or for an error.
pub fn beep(success: bool) {
    #[cfg(windows)]
    {
        use windows::Win32::{
            System::Diagnostics::Debug::MessageBeep,
            UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK},
        };
        let _ = unsafe { MessageBeep(if success { MB_OK } else { MB_ICONERROR }) };
    }
    #[cfg(not(windows))]
    let _ = success;
}

pub fn write_png(image: &RgbaImage, path: &Path) -> AppResult<()> {
    fs::write(path, encode_png(image)?).map_err(|e| file_error(path, e))
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Image,
    Video,
    Text,
}

impl Kind {
    fn file_name(self, number: u64, stamp: &str) -> String {
        match self {
            Kind::Image => format!("image{number}{stamp}.png"),
            Kind::Video => format!("video{number}{stamp}.mp4"),
            Kind::Text => format!("text{number}{stamp}.txt"),
        }
    }

    fn of(extension: &str) -> Option<Kind> {
        match extension.to_lowercase().as_str() {
            "png" => Some(Kind::Image),
            "mp4" => Some(Kind::Video),
            "txt" => Some(Kind::Text),
            _ => None,
        }
    }

    /// Kind and number for a name like `image12 2026-12-28 22.30.05.png`, or like
    /// `image12.png` from before there were dates; `None` for any other name.
    fn parse(name: &str) -> Option<(Kind, u32)> {
        let name = name.to_lowercase();
        let (name, extension) = name.rsplit_once('.')?;
        let kind = Kind::of(extension)?;
        let rest = name.strip_prefix(match kind {
            Kind::Image => "image",
            Kind::Video => "video",
            Kind::Text => "text",
        })?;
        let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
        let (number, stamp) = rest.split_at(digits);
        (stamp.is_empty() || is_stamp(stamp)).then_some((kind, number.parse().ok()?))
    }
}

/// The local time for in a file name. Colons are not allowed there.
fn stamp() -> String {
    chrono::Local::now()
        .format(" %Y-%m-%d %H.%M.%S")
        .to_string()
}

fn is_stamp(text: &str) -> bool {
    const PATTERN: &[u8] = b" 0000-00-00 00.00.00";
    text.len() == PATTERN.len()
        && text.bytes().zip(PATTERN).all(|(c, &p)| match p {
            b'0' => c.is_ascii_digit(),
            _ => c == p,
        })
}

/// Create the next `image1`, `image2`… or `video1`…, with the date and time, as an empty file.
/// Counts on from the highest existing number and never overwrites a file.
pub fn reserve(folder: &Path, kind: Kind) -> AppResult<(File, PathBuf)> {
    reserve_at(folder, kind, &stamp())
}

fn reserve_at(folder: &Path, kind: Kind, stamp: &str) -> AppResult<(File, PathBuf)> {
    fs::create_dir_all(folder).map_err(|e| file_error(folder, e))?;
    let mut number = next_number(folder, kind).map_err(|e| file_error(folder, e))?;
    loop {
        let path = folder.join(kind.file_name(number, stamp));
        match File::create_new(&path) {
            Ok(file) => return Ok((file, path)),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => number += 1,
            Err(e) => return Err(file_error(&path, e)),
        }
    }
}

/// Save under the next free number and return the path.
pub fn save_numbered(image: &RgbaImage, folder: &Path) -> AppResult<PathBuf> {
    write_numbered(folder, Kind::Image, &encode_png(image)?)
}

fn write_numbered(folder: &Path, kind: Kind, contents: &[u8]) -> AppResult<PathBuf> {
    let (mut file, path) = reserve(folder, kind)?;
    match file.write_all(contents) {
        Ok(()) => Ok(path),
        Err(e) => {
            drop(file);
            let _ = fs::remove_file(&path);
            Err(file_error(&path, e))
        }
    }
}

/// Save a new capture and put it on the clipboard. One may fail without the other.
pub fn keep(
    image: &RgbaImage,
    folder: AppResult<PathBuf>,
    clipboard: &ClipboardState,
) -> (AppResult<PathBuf>, AppResult<()>) {
    let png = match encode_png(image) {
        Ok(png) => png,
        Err(error) => return (Err(error), clipboard.write(image)),
    };
    (
        folder.and_then(|dir| write_numbered(&dir, Kind::Image, &png)),
        clipboard.write_encoded(image, &png),
    )
}

/// Update a text, or save a new one under the next free number.
pub fn save_text(folder: &Path, name: Option<&str>, text: &str) -> AppResult<PathBuf> {
    // The mark at the start tells Excel that this is UTF-8.
    let contents = format!(
        "\u{feff}{}",
        text.replace("\r\n", "\n").replace('\n', "\r\n")
    );
    let Some(name) = name else {
        return write_numbered(folder, Kind::Text, contents.as_bytes());
    };
    let path = capture_path(folder, name, Some(Kind::Text))?;
    fs::write(&path, contents).map_err(|e| file_error(&path, e))?;
    Ok(path)
}

pub fn read_text(folder: &Path, name: &str) -> AppResult<String> {
    let path = capture_path(folder, name, Some(Kind::Text))?;
    let bytes = fs::read(&path)
        .map_err(|e| AppError::File(format!("Could not open {}: {e}", path.display())))?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(text.trim_start_matches('\u{feff}').replace("\r\n", "\n"))
}

/// Like `Kind::parse`, but also knows the names the user gave. Those have number 0.
fn recognize(name: &str, given: &BTreeSet<String>) -> Option<(Kind, u32)> {
    Kind::parse(name).or_else(|| {
        let (_, extension) = name.rsplit_once('.')?;
        given.contains(name).then_some((Kind::of(extension)?, 0))
    })
}

fn next_number(folder: &Path, kind: Kind) -> std::io::Result<u64> {
    let highest = numbered_files(folder)?
        .filter(|(k, _, _)| *k == kind)
        .map(|(_, number, _)| number)
        .max();
    Ok(highest.map_or(1, |n| u64::from(n) + 1))
}

fn numbered_files(folder: &Path) -> std::io::Result<impl Iterator<Item = (Kind, u32, DirEntry)>> {
    let given = names::load(folder);
    Ok(fs::read_dir(folder)?.flatten().filter_map(move |entry| {
        let (kind, number) = recognize(entry.file_name().to_str()?, &given)?;
        Some((kind, number, entry))
    }))
}

#[derive(Debug, Serialize)]
pub struct SavedCapture {
    pub kind: Kind,
    pub name: String,
    pub path: PathBuf,
    /// Milliseconds since 1970; tells the UI when a thumbnail is outdated.
    pub modified: u64,
    /// When it was taken; saving changes does not alter this.
    pub created: u64,
}

/// All saved captures, newest first. A folder that does not exist yet is empty.
pub fn list_captures(folder: &Path) -> AppResult<Vec<SavedCapture>> {
    let files = match numbered_files(folder) {
        Ok(files) => files,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(file_error(folder, e)),
    };
    let mut files: Vec<_> = files
        .map(|(kind, number, entry)| {
            let (created, modified) = entry.metadata().map_or((0, 0), |m| {
                let modified = millis(m.modified());
                // A file that was copied is newer than its contents.
                let created = m.created().map_or(modified, |t| millis(Ok(t)));
                (created.min(modified), modified)
            });
            let capture = SavedCapture {
                kind,
                name: entry.file_name().to_string_lossy().into_owned(),
                path: entry.path(),
                modified,
                created,
            };
            (number, capture)
        })
        .collect();
    // Each kind counts separately, so the number alone gives no order.
    files.sort_by_key(|(number, capture)| Reverse((capture.created, *number)));
    Ok(files.into_iter().map(|(_, capture)| capture).collect())
}

fn millis(time: std::io::Result<SystemTime>) -> u64 {
    time.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64)
}

/// Only names that Snipix or the user gave to a capture, directly in `folder`, are allowed.
fn capture_path(folder: &Path, name: &str, only: Option<Kind>) -> AppResult<PathBuf> {
    match recognize(name, &names::load(folder)) {
        Some((kind, _)) if only.is_none_or(|k| k == kind) => Ok(folder.join(name)),
        _ => Err(AppError::Invalid(format!(
            "{name} is not a Snipix capture."
        ))),
    }
}

pub fn video_path(folder: &Path, name: &str) -> AppResult<PathBuf> {
    capture_path(folder, name, Some(Kind::Video))
}

/// Paths of the captures that still exist. One wrong name refuses them all.
pub fn capture_paths(folder: &Path, names: &[String]) -> AppResult<Vec<PathBuf>> {
    let paths: AppResult<Vec<_>> = names
        .iter()
        .map(|n| capture_path(folder, n, None))
        .collect();
    Ok(paths?.into_iter().filter(|p| p.exists()).collect())
}

/// Give a capture another name. The extension stays, and no other file is replaced.
pub fn rename(folder: &Path, name: &str, title: &str) -> AppResult<PathBuf> {
    let from = capture_path(folder, name, None)?;
    let (_, extension) = name.rsplit_once('.').unwrap_or_default();
    let title = title.trim();
    // The extension may have been typed too.
    let title = match title.rsplit_once('.') {
        Some((start, end)) if end.eq_ignore_ascii_case(extension) => start.trim_end(),
        _ => title,
    };
    names::check(title)?;
    let new_name = format!("{title}.{extension}");
    let to = folder.join(&new_name);
    if to == from {
        return Ok(from);
    }
    // Where case does not matter, a name that only differs in that is the same file.
    let same_file =
        cfg!(not(target_os = "linux")) && new_name.to_lowercase() == name.to_lowercase();
    if to.exists() && !same_file {
        return Err(AppError::Invalid(format!(
            "There is already a file named {new_name}."
        )));
    }
    if Kind::parse(&new_name).is_none() {
        // First, so that the file cannot get lost from the gallery halfway.
        names::add(folder, &new_name).map_err(|e| file_error(folder, e))?;
    }
    fs::rename(&from, &to)
        .map_err(|e| AppError::File(format!("{name} could not be renamed: {e}")))?;
    Ok(to)
}

/// Load a capture by file name.
pub fn read_capture(folder: &Path, name: &str) -> AppResult<(RgbaImage, PathBuf)> {
    let path = capture_path(folder, name, Some(Kind::Image))?;
    let bytes = fs::read(&path)
        .map_err(|e| AppError::File(format!("Could not open {}: {e}", path.display())))?;
    let image = image::load_from_memory(&bytes)
        .map_err(|e| AppError::File(format!("Could not open {}: {e}", path.display())))?;
    Ok((image.into_rgba8(), path))
}

/// Shrink to fit, keeping the aspect ratio. Small images are left as they are.
pub fn thumbnail(image: RgbaImage, width: u32, height: u32) -> RgbaImage {
    if image.width() <= width && image.height() <= height {
        return image;
    }
    DynamicImage::ImageRgba8(image)
        .thumbnail(width, height)
        .into_rgba8()
}

/// Width and height as little-endian u32, followed by RGBA rows.
pub fn pack(image: &RgbaImage) -> Vec<u8> {
    pack_with_path(image, None)
}

/// Like `pack`, with the image's file path as UTF-8 text at the end.
pub fn pack_with_path(image: &RgbaImage, path: Option<&Path>) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(8 + image.as_raw().len());
    bytes.extend(image.width().to_le_bytes());
    bytes.extend(image.height().to_le_bytes());
    bytes.extend(image.as_raw());
    if let Some(path) = path {
        bytes.extend(path.to_string_lossy().as_bytes());
    }
    bytes
}

pub fn unpack(bytes: &[u8]) -> AppResult<RgbaImage> {
    match unpack_with_path(bytes)? {
        (image, None) => Ok(image),
        _ => Err(malformed()),
    }
}

pub fn unpack_with_path(bytes: &[u8]) -> AppResult<(RgbaImage, Option<PathBuf>)> {
    let (header, rest) = bytes.split_at_checked(8).ok_or_else(malformed)?;
    let width = u32::from_le_bytes(header[..4].try_into().unwrap());
    let height = u32::from_le_bytes(header[4..].try_into().unwrap());
    let size = usize::try_from(u64::from(width) * u64::from(height))
        .ok()
        .and_then(|n| n.checked_mul(4))
        .filter(|&n| n > 0)
        .ok_or_else(malformed)?;
    let (pixels, path) = rest.split_at_checked(size).ok_or_else(malformed)?;
    let path = std::str::from_utf8(path).map_err(|_| malformed())?;
    let image = RgbaImage::from_raw(width, height, pixels.to_vec()).ok_or_else(malformed)?;
    Ok((image, (!path.is_empty()).then(|| path.into())))
}

fn malformed() -> AppError {
    AppError::Invalid("Malformed image data.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> RgbaImage {
        RgbaImage::from_fn(3, 2, |x, y| {
            image::Rgba([x as u8, y as u8, 7, 255 - x as u8])
        })
    }

    /// Like a capture from before there were dates in the names.
    fn save_plain(folder: &Path) -> AppResult<PathBuf> {
        let (mut file, path) = reserve_at(folder, Kind::Image, "")?;
        file.write_all(&encode_png(&sample())?).unwrap();
        Ok(path)
    }

    #[test]
    fn new_names_have_the_local_time() {
        let dir = std::env::temp_dir().join(format!("snipix-stamp-{}", std::process::id()));
        save_plain(&dir).unwrap();
        let path = save_numbered(&sample(), &dir).unwrap();
        let name = path.file_name().unwrap().to_str().unwrap();
        let time = name
            .strip_prefix("image2 ")
            .and_then(|n| n.strip_suffix(".png"))
            .unwrap();
        let time = chrono::NaiveDateTime::parse_from_str(time, "%Y-%m-%d %H.%M.%S").unwrap();
        let age = chrono::Local::now().naive_local() - time;
        assert!((0..60).contains(&age.num_seconds()));
        assert_eq!(read_capture(&dir, name).unwrap().0, sample());
        // Old and new names count on together.
        assert_eq!(save_plain(&dir).unwrap(), dir.join("image3.png"));
        assert_eq!(list_captures(&dir).unwrap().len(), 3);
        for other in [
            "image2 2026-12-28.png",
            "image2 copy.png",
            "image 2026-12-28 22.30.05.png",
            "image2 2026-12-28 22.30.05 (1).png",
        ] {
            assert_eq!(Kind::parse(other), None, "{other}");
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    #[ignore = "replaces what is on the clipboard"]
    fn a_capture_is_saved_and_copied() {
        let folder = std::env::temp_dir().join(format!("snipix-keep-{}", std::process::id()));
        let clipboard = ClipboardState::default();
        let (path, copied) = keep(&sample(), Ok(folder.clone()), &clipboard);
        copied.unwrap();
        let path = path.unwrap();
        assert_eq!(image::open(&path).unwrap().to_rgba8(), sample());
        assert_eq!(
            clipboard.read().unwrap().dimensions(),
            sample().dimensions()
        );
        // Without a folder the copy still works.
        let (path, copied) = keep(&sample(), Err(AppError::File(String::new())), &clipboard);
        assert!(path.is_err() && copied.is_ok());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn pack_round_trips() {
        assert_eq!(unpack(&pack(&sample())).unwrap(), sample());
    }

    #[test]
    fn path_round_trips() {
        let path = Path::new("C:/Bilder/Skärmbild/image1.png");
        let (image, out) = unpack_with_path(&pack_with_path(&sample(), Some(path))).unwrap();
        assert_eq!((image, out.as_deref()), (sample(), Some(path)));
    }

    #[test]
    fn numbered_names_count_up_and_never_overwrite() {
        let dir = std::env::temp_dir().join(format!("snipix-names-{}", std::process::id()));
        let folder = dir.join("created/on demand");
        let name = || {
            let path = save_plain(&folder).unwrap();
            path.file_name().unwrap().to_str().unwrap().to_owned()
        };
        assert_eq!(name(), "image1.png");
        assert_eq!(name(), "image2.png");
        // A deleted capture leaves its number unused, so order stays meaningful.
        fs::remove_file(folder.join("image1.png")).unwrap();
        fs::write(folder.join("Image9.PNG"), "mine").unwrap();
        fs::write(folder.join("image_20.png"), "").unwrap();
        assert_eq!(name(), "image10.png");
        assert_eq!(fs::read(folder.join("Image9.PNG")).unwrap(), b"mine");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn saved_captures_are_listed_newest_first_and_can_be_read() {
        let dir = std::env::temp_dir().join(format!("snipix-list-{}", std::process::id()));
        assert!(list_captures(&dir).unwrap().is_empty());
        for _ in 0..11 {
            save_plain(&dir).unwrap();
        }
        fs::write(dir.join("holiday.png"), "").unwrap();
        let names: Vec<_> = list_captures(&dir)
            .unwrap()
            .into_iter()
            .map(|c| c.name)
            .collect();
        assert_eq!(names.len(), 11);
        assert_eq!(names[..3], ["image11.png", "image10.png", "image9.png"]);
        assert_eq!(read_capture(&dir, "image2.png").unwrap().0, sample());
        for name in [
            "holiday.png",
            "../image1.png",
            "image1.png/../x",
            "image99.png",
        ] {
            assert!(read_capture(&dir, name).is_err());
        }
        let paths = |names: &[&str]| {
            let names: Vec<_> = names.iter().map(|n| n.to_string()).collect();
            capture_paths(&dir, &names)
        };
        let gone_is_skipped = paths(&["image2.png", "image99.png"]).unwrap();
        assert_eq!(gone_is_skipped, [dir.join("image2.png")]);
        assert!(paths(&["image2.png", "holiday.png"]).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn pictures_and_videos_count_separately_and_are_listed_together() {
        let dir = std::env::temp_dir().join(format!("snipix-kinds-{}", std::process::id()));
        let names = || -> Vec<_> {
            let captures = list_captures(&dir).unwrap();
            captures.into_iter().map(|c| c.name).collect()
        };
        for _ in 0..2 {
            save_plain(&dir).unwrap();
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
        let (_, video) = reserve_at(&dir, Kind::Video, "").unwrap();
        assert_eq!(names(), ["video1.mp4", "image2.png", "image1.png"]);
        assert_eq!(video_path(&dir, "video1.mp4").unwrap(), video);
        assert!(video_path(&dir, "image1.png").is_err());
        assert!(read_capture(&dir, "video1.mp4").is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn texts_are_numbered_and_can_be_changed() {
        let dir = std::env::temp_dir().join(format!("snipix-text-{}", std::process::id()));
        let text = "Å\tb\n\t2";
        let path = save_text(&dir, None, text).unwrap();
        assert!(path.to_str().unwrap().contains("text1 20"));
        fs::rename(&path, dir.join("text1.txt")).unwrap();
        let path = dir.join("text1.txt");
        assert_eq!(fs::read(&path).unwrap(), "\u{feff}Å\tb\r\n\t2".as_bytes());
        assert_eq!(read_text(&dir, "text1.txt").unwrap(), text);
        save_text(&dir, Some("text1.txt"), "new").unwrap();
        assert_eq!(read_text(&dir, "text1.txt").unwrap(), "new");
        assert!(save_text(&dir, Some("../text1.txt"), "x").is_err());
        assert!(save_text(&dir, Some("image1.png"), "x").is_err());
        assert_eq!(list_captures(&dir).unwrap()[0].kind, Kind::Text);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_renamed_capture_stays_a_capture() {
        let dir = std::env::temp_dir().join(format!("snipix-rename-{}", std::process::id()));
        for _ in 0..2 {
            save_plain(&dir).unwrap();
        }
        fs::write(dir.join("holiday.png"), "mine").unwrap();
        let created = list_captures(&dir).unwrap()[1].created;
        let path = rename(&dir, "image1.png", " Fel vid inloggning v1.2 å.PNG ").unwrap();
        let name = "Fel vid inloggning v1.2 å.png";
        assert_eq!(path, dir.join(name));
        assert!(!dir.join("image1.png").exists());
        let listed = || -> Vec<_> {
            let captures = list_captures(&dir).unwrap();
            captures.into_iter().map(|c| (c.name, c.created)).collect()
        };
        assert_eq!(listed().len(), 2);
        assert!(listed().contains(&(name.to_owned(), created)));
        assert_eq!(read_capture(&dir, name).unwrap().0, sample());

        // Twice, only in case, and back to a numbered name.
        rename(&dir, name, "Login").unwrap();
        rename(&dir, "Login.png", "login").unwrap();
        assert!(listed().iter().any(|(n, _)| n == "login.png"));
        rename(&dir, "login.png", "image7").unwrap();
        assert_eq!(save_plain(&dir).unwrap(), dir.join("image8.png"));

        assert!(rename(&dir, "image7.png", "holiday").is_err());
        assert_eq!(fs::read(dir.join("holiday.png")).unwrap(), b"mine");
        assert!(rename(&dir, "holiday.png", "x").is_err());
        for bad in [
            "", " ", ".png", "../x", "a/b", "a\\b", "a:b", "nul", "COM1.x", ".x", "x.",
        ] {
            assert!(rename(&dir, "image7.png", bad).is_err(), "{bad}");
        }
        assert!(rename(&dir, "image7.png", &"x".repeat(101)).is_err());
        fs::write(
            dir.join(".snipix.json"),
            r#"["../holiday.png", "holiday.png"]"#,
        )
        .unwrap();
        assert!(read_capture(&dir, "../holiday.png").is_err());
        assert!(capture_paths(&dir, &["holiday.png".into()]).is_ok());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn thumbnails_fit_and_never_enlarge() {
        assert_eq!(
            thumbnail(RgbaImage::new(3840, 2160), 240, 150).dimensions(),
            (240, 135)
        );
        assert_eq!(thumbnail(sample(), 240, 150), sample());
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
