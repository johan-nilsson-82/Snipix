//! Names that the user gave to captures. Snipix knows its own files by names like
//! `image12.png`; the others are in a hidden list in the same folder, so that files
//! of other programs are never shown or deleted, and the list moves with the folder.

use std::{collections::BTreeSet, fs, io, path::Path, sync::Mutex};

use crate::error::{AppError, AppResult};

const LIST: &str = ".snipix.json";
const LONGEST: usize = 100;

pub fn load(folder: &Path) -> BTreeSet<String> {
    let names: BTreeSet<String> = fs::read(folder.join(LIST))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    // Someone may have edited the list; it must not lead out of the folder.
    names
        .into_iter()
        .filter(|name| check(name).is_ok())
        .collect()
}

pub fn add(folder: &Path, name: &str) -> io::Result<()> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _guard = ONE_AT_A_TIME.lock().unwrap();
    let mut names = load(folder);
    if !names.insert(name.to_owned()) {
        return Ok(());
    }
    let temp = folder.join(".snipix.tmp");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const HIDDEN: u32 = 2;
        options.attributes(HIDDEN);
    }
    serde_json::to_writer_pretty(options.open(&temp)?, &names)?;
    fs::rename(temp, folder.join(LIST))
}

/// Refuses what is not a plain file name on any of the systems.
pub fn check(name: &str) -> AppResult<()> {
    let base = name.split('.').next().unwrap_or_default().trim_end();
    let base = base.to_uppercase();
    let device = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (base.starts_with("COM") || base.starts_with("LPT"))
            && base.chars().count() == 4
            && base.ends_with(|c: char| c.is_ascii_digit());
    let problem = if name.contains(|c: char| c.is_control() || "/\\:*?\"<>|".contains(c)) {
        "A name cannot contain / \\ : * ? \" < > |"
    } else if name.is_empty() || name.starts_with('.') || name.ends_with(['.', ' ']) {
        "Type a name that does not start or end with a dot."
    } else if name.chars().count() > LONGEST {
        "That name is too long."
    } else if device {
        "Windows keeps that name for itself."
    } else {
        return Ok(());
    };
    Err(AppError::Invalid(problem.into()))
}
