//! Moves files to the Recycle Bin or trash, or deletes them for good.

use std::path::PathBuf;

/// Tries every file, then reports the first problem.
pub fn delete(files: &[PathBuf]) -> Result<(), String> {
    let results: Vec<_> = files.iter().map(std::fs::remove_file).collect();
    results
        .into_iter()
        .collect::<Result<(), _>>()
        .map_err(|e| e.to_string())
}

/// A drive may have no Recycle Bin. Windows then asks before deleting for good,
/// so afterwards some of the files can still be there.
#[cfg(windows)]
pub fn recycle(files: &[PathBuf], owner: isize) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::HWND,
            UI::Shell::{
                SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT,
                FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW,
            },
        },
    };

    if files.is_empty() {
        return Ok(()); // an empty list is an error to Windows
    }
    // Each path ends with a zero, and the list with another one.
    let mut list: Vec<u16> = Vec::new();
    for file in files {
        let path = file.as_os_str().encode_wide();
        list.extend(path.map(|c| {
            if c == u16::from(b'/') {
                u16::from(b'\\')
            } else {
                c
            }
        }));
        list.push(0);
    }
    list.push(0);
    let flags =
        FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING | FOF_SILENT | FOF_NOERRORUI;
    let mut operation = SHFILEOPSTRUCTW {
        hwnd: HWND(owner as *mut _),
        wFunc: FO_DELETE,
        pFrom: PCWSTR(list.as_ptr()),
        fFlags: flags.0 as u16,
        ..Default::default()
    };
    const CANCELLED: i32 = 1223;
    match unsafe { SHFileOperationW(&mut operation) } {
        0 | CANCELLED => Ok(()),
        code => Err(format!("Windows error {code}")),
    }
}

#[cfg(not(windows))]
pub fn recycle(files: &[PathBuf], _owner: isize) -> Result<(), String> {
    #[allow(unused_mut)]
    let mut trash = trash::TrashContext::new();
    // The default asks Finder to do it, which macOS can refuse without a permission.
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        trash.set_delete_method(DeleteMethod::NsFileManager);
    }
    trash.delete_all(files).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn deleting_for_good_goes_on_after_a_problem() {
        let dir = std::env::temp_dir().join(format!("snipix-delete-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let files = ["missing.png", "a.png", "keep.png"].map(|name| dir.join(name));
        for file in &files[1..] {
            fs::write(file, "Snipix test").unwrap();
        }
        assert!(delete(&files[..2]).is_err());
        assert!(!files[1].exists() && files[2].exists());
        delete(&files[2..]).unwrap();
        fs::remove_dir(&dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "leaves two small files in the Recycle Bin"]
    fn only_the_given_files_disappear() {
        let dir = std::env::temp_dir().join(format!("snipix-recycle-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let files: Vec<_> = ["a å.png", "b.png", "keep.png"]
            .iter()
            .map(|name| dir.join(name))
            .collect();
        for file in &files {
            fs::write(file, "Snipix test").unwrap();
        }
        recycle(&files[..2], 0).unwrap();
        assert!(!files[0].exists() && !files[1].exists() && files[2].exists());
        recycle(&[], 0).unwrap();
        fs::remove_dir_all(&dir).unwrap();
    }
}
