//! Which program a window belongs to, to recognize a pop-up by.

use std::{collections::HashMap, ffi::c_void, path::Path, sync::Mutex};

use windows::{
    core::{BOOL, HSTRING, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM},
        Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW},
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::WindowsAndMessaging::{EnumChildWindows, GetWindowTextW, GetWindowThreadProcessId},
    },
};

use super::{Source, Window};

/// Store apps are shown inside a window of this program.
const APP_HOST: &str = "ApplicationFrameHost.exe";

pub fn title(window: HWND) -> String {
    let mut text = [0u16; 256];
    let length = unsafe { GetWindowTextW(window, &mut text) };
    String::from_utf16_lossy(&text[..length.max(0) as usize])
}

fn process_of(window: HWND) -> u32 {
    let mut process = 0;
    unsafe { GetWindowThreadProcessId(window, Some(&mut process)) };
    process
}

/// Path of the program that shows this window. Asked while listing the windows,
/// because a pop-up can be gone a moment later.
pub fn program(window: HWND) -> Option<String> {
    let process = process_of(window);
    let path = path_of(process)?;
    if file_name(&path) != APP_HOST {
        return Some(path);
    }
    let mut search = (process, None::<u32>);
    unsafe {
        let _ = EnumChildWindows(
            Some(window),
            Some(other_process),
            LPARAM(&raw mut search as isize),
        );
    }
    search.1.and_then(path_of).or(Some(path))
}

unsafe extern "system" fn other_process(child: HWND, search: LPARAM) -> BOOL {
    let (host, found) = &mut *(search.0 as *mut (u32, Option<u32>));
    let process = process_of(child);
    if process != *host {
        *found = Some(process);
    }
    found.is_none().into()
}

fn path_of(process: u32) -> Option<String> {
    let mut path = [0u16; 1024];
    let mut length = path.len() as u32;
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process).ok()?;
        let result = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(path.as_mut_ptr()),
            &mut length,
        );
        let _ = CloseHandle(handle);
        result.ok()?;
    }
    Some(String::from_utf16_lossy(&path[..length as usize]))
}

fn file_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

pub fn source(window: &Window) -> Source {
    let path = window.program.as_deref().unwrap_or_default();
    Source {
        name: description(path),
        file: file_name(path),
        title: window.title.clone(),
    }
}

/// The name a program gives itself, such as "Google Chrome". Empty if it has none.
fn description(path: &str) -> String {
    static KNOWN: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
    let mut known = KNOWN.lock().unwrap();
    known
        .get_or_insert_default()
        .entry(path.to_owned())
        .or_insert_with(|| read_description(path).unwrap_or_default())
        .clone()
}

fn read_description(path: &str) -> Option<String> {
    let file = HSTRING::from(path);
    let size = unsafe { GetFileVersionInfoSizeW(&file, None) };
    if size == 0 {
        return None;
    }
    let mut info = vec![0u8; size as usize];
    unsafe { GetFileVersionInfoW(&file, None, size, info.as_mut_ptr().cast()) }.ok()?;
    let languages = value(&info, "\\VarFileInfo\\Translation", 1)?;
    languages.as_chunks::<4>().0.iter().find_map(|l| {
        let (language, codes) = (
            u16::from_le_bytes([l[0], l[1]]),
            u16::from_le_bytes([l[2], l[3]]),
        );
        let key = format!("\\StringFileInfo\\{language:04x}{codes:04x}\\FileDescription");
        let text: Vec<u16> = value(&info, &key, 2)?
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes(*c))
            .take_while(|&c| c != 0)
            .collect();
        let text = String::from_utf16_lossy(&text).trim().to_owned();
        (!text.is_empty()).then_some(text)
    })
}

/// Lengths are in bytes for data, and in characters of two bytes for text.
fn value<'a>(info: &'a [u8], key: &str, unit: usize) -> Option<&'a [u8]> {
    let mut start: *mut c_void = std::ptr::null_mut();
    let mut length = 0u32;
    let found = unsafe {
        VerQueryValueW(
            info.as_ptr().cast(),
            &HSTRING::from(key),
            &mut start,
            &mut length,
        )
    };
    if !found.as_bool() || start.is_null() {
        return None;
    }
    let offset = (start as usize).checked_sub(info.as_ptr() as usize)?;
    info.get(offset..offset + length as usize * unit)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "depends on what is open"]
    fn open_windows_have_a_program() {
        let windows = super::super::windows();
        let count = |f: fn(&Source) -> bool| windows.iter().map(source).filter(f).count();
        println!(
            "{} windows, {} with a file, {} with a name, {} with a title",
            windows.len(),
            count(|s| !s.file.is_empty()),
            count(|s| !s.name.is_empty()),
            count(|s| !s.title.is_empty())
        );
        assert!(count(|s| !s.file.is_empty()) > 0);
    }

    #[test]
    fn a_program_is_described() {
        let windows = std::env::var("SystemRoot").unwrap();
        let path = format!("{windows}\\explorer.exe");
        assert_eq!(file_name(&path), "explorer.exe");
        assert!(!description(&path).is_empty());
        assert_eq!(description("C:\\no such program.exe"), "");
        assert_eq!(description(""), "");
        let own = path_of(std::process::id()).unwrap();
        assert_eq!(
            own.to_lowercase(),
            std::env::current_exe()
                .unwrap()
                .to_string_lossy()
                .to_lowercase()
        );
    }
}
