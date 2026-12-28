//! Finds the window, and the parts of it, under a point. Windows are listed
//! when the screen is captured. Their parts are looked up through UI
//! Automation, which works even though the selection overlay covers them.

use std::{
    sync::{mpsc, OnceLock},
    thread,
    time::{Duration, Instant},
};

use windows::{
    core::{Interface, Result, BOOL},
    Win32::{
        Foundation::{HWND, LPARAM, RECT},
        Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
        Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        },
        System::{
            Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED},
            Threading::{AttachThreadInput, GetCurrentProcessId, GetCurrentThreadId},
        },
        UI::{
            Accessibility::{
                CUIAutomation8, IUIAutomation, IUIAutomation2, IUIAutomationCacheRequest,
                IUIAutomationCondition, IUIAutomationElement, TreeScope_Children,
                UIA_BoundingRectanglePropertyId, UIA_IsOffscreenPropertyId,
            },
            WindowsAndMessaging::{
                EnumWindows, GetForegroundWindow, GetWindowLongW, GetWindowThreadProcessId,
                IsHungAppWindow, IsIconic, IsWindowVisible, SetForegroundWindow, SetWindowLongW,
                GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
            },
        },
    },
};

use super::{source_windows, Area, Window};

/// Deep trees and slow programs must not make the highlight lag behind.
const TIME_LIMIT: Duration = Duration::from_millis(300);
const MAX_DEPTH: usize = 40;

/// Visible windows of other programs, front to back.
pub fn windows() -> Vec<Window> {
    let mut found = Vec::new();
    let _ = unsafe { EnumWindows(Some(collect), LPARAM(&raw mut found as isize)) };
    found
}

unsafe extern "system" fn collect(hwnd: HWND, found: LPARAM) -> BOOL {
    let found = &mut *(found.0 as *mut Vec<Window>);
    if let Some(area) = visible_area(hwnd) {
        found.push(Window {
            handle: hwnd.0 as isize,
            area,
            title: source_windows::title(hwnd),
            program: source_windows::program(hwnd),
        });
    }
    true.into()
}

unsafe fn visible_area(hwnd: HWND) -> Option<Area> {
    let mut process = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut process));
    let click_through = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TRANSPARENT.0 != 0;
    if process == GetCurrentProcessId()
        || click_through
        || !IsWindowVisible(hwnd).as_bool()
        || IsIconic(hwnd).as_bool()
    {
        return None;
    }
    // Windows on other virtual desktops and suspended apps are "cloaked".
    let mut cloaked = 0u32;
    let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&raw mut cloaked).cast(), 4);
    // Without the invisible resize border that GetWindowRect includes.
    let mut rect = RECT::default();
    let size = size_of::<RECT>() as u32;
    DwmGetWindowAttribute(
        hwnd,
        DWMWA_EXTENDED_FRAME_BOUNDS,
        (&raw mut rect).cast(),
        size,
    )
    .ok()?;
    (cloaked == 0).then(|| area(rect)).filter(|a| !a.is_empty())
}

/// A point on the display with the window that is in use. Games may hide the
/// mouse pointer or leave it on another display.
pub fn active_display() -> Option<(i32, i32)> {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        let window = GetForegroundWindow();
        if window.is_invalid() {
            return None;
        }
        let monitor = MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST);
        GetMonitorInfoW(monitor, &mut info)
            .as_bool()
            .then_some((info.rcMonitor.left, info.rcMonitor.top))
    }
}

/// Windows can refuse to give the keyboard to a window while another program is in use. It
/// allows it to a thread that shares its input with that program, so do that for a moment.
pub fn bring_to_front(window: isize) {
    let hwnd = HWND(window as *mut _);
    unsafe {
        let front = GetForegroundWindow();
        if front == hwnd || SetForegroundWindow(hwnd).as_bool() && GetForegroundWindow() == hwnd {
            return;
        }
        if front.is_invalid() || IsHungAppWindow(front).as_bool() {
            return;
        }
        let (own, other) = (GetCurrentThreadId(), GetWindowThreadProcessId(front, None));
        if AttachThreadInput(own, other, true).as_bool() {
            let _ = SetForegroundWindow(hwnd);
            let _ = AttachThreadInput(own, other, false);
        }
    }
}

/// Browsers stop updating pages behind a window that covers them, and then
/// cannot describe them either. Tool windows do not count as covering. They are
/// also left out of Alt+Tab.
pub fn mark_as_overlay(window: isize) {
    let hwnd = HWND(window as *mut _);
    unsafe {
        let style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        let style = (style & !WS_EX_APPWINDOW.0) | WS_EX_TOOLWINDOW.0;
        SetWindowLongW(hwnd, GWL_EXSTYLE, style as i32);
    }
}

fn area(rect: RECT) -> Area {
    Area {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
    }
}

struct Question {
    window: isize,
    x: i32,
    y: i32,
    answer: mpsc::Sender<Vec<Area>>,
}

/// Nested parts of a window at a point, from large to small. Empty if the
/// program does not describe its contents or has closed in the meantime.
pub fn parts_at(window: isize, x: i32, y: i32) -> Vec<Area> {
    static WORKER: OnceLock<mpsc::Sender<Question>> = OnceLock::new();
    let worker = WORKER.get_or_init(|| {
        let (sender, questions) = mpsc::channel::<Question>();
        thread::spawn(move || {
            let finder = Finder::new();
            for q in questions {
                let parts = finder.as_ref().map(|f| f.parts(q.window, q.x, q.y));
                let _ = q.answer.send(parts.unwrap_or_default());
            }
        });
        sender
    });
    let (answer, result) = mpsc::channel();
    let question = Question {
        window,
        x,
        y,
        answer,
    };
    if worker.send(question).is_err() {
        return Vec::new();
    }
    result.recv().unwrap_or_default()
}

struct Finder {
    automation: IUIAutomation,
    everything: IUIAutomationCondition,
    cache: IUIAutomationCacheRequest,
}

impl Finder {
    fn new() -> Result<Self> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let automation: IUIAutomation =
                CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)?;
            if let Ok(timeouts) = automation.cast::<IUIAutomation2>() {
                let limit = TIME_LIMIT.as_millis() as u32;
                let _ = timeouts.SetConnectionTimeout(limit);
                let _ = timeouts.SetTransactionTimeout(limit);
            }
            let cache = automation.CreateCacheRequest()?;
            cache.AddProperty(UIA_BoundingRectanglePropertyId)?;
            cache.AddProperty(UIA_IsOffscreenPropertyId)?;
            Ok(Self {
                everything: automation.ControlViewCondition()?,
                automation,
                cache,
            })
        }
    }

    fn parts(&self, window: isize, x: i32, y: i32) -> Vec<Area> {
        match unsafe { self.automation.ElementFromHandle(HWND(window as *mut _)) } {
            Ok(root) => self.descend(&root, x, y, Instant::now() + TIME_LIMIT, 0),
            Err(_) => Vec::new(),
        }
    }

    fn descend(
        &self,
        parent: &IUIAutomationElement,
        x: i32,
        y: i32,
        deadline: Instant,
        depth: usize,
    ) -> Vec<Area> {
        if depth == MAX_DEPTH || Instant::now() > deadline {
            return Vec::new();
        }
        let mut children = self.children_at(parent, x, y).unwrap_or_default();
        children.sort_by_key(|(_, area)| area.size());
        let mut best: Vec<Area> = Vec::new();
        // Empty helper panes may lie on top of the real contents, so another
        // child is tried when the smallest one leads nowhere.
        for (child, area) in children.into_iter().take(4) {
            let mut path = vec![area];
            path.extend(self.descend(&child, x, y, deadline, depth + 1));
            let leads_on = path.len() > 1;
            if best.is_empty() || (leads_on && path.last().unwrap().size() < best[0].size()) {
                best = path;
            }
            if leads_on {
                break;
            }
        }
        best
    }

    fn children_at(
        &self,
        parent: &IUIAutomationElement,
        x: i32,
        y: i32,
    ) -> Result<Vec<(IUIAutomationElement, Area)>> {
        let mut found = Vec::new();
        unsafe {
            let children =
                parent.FindAllBuildCache(TreeScope_Children, &self.everything, &self.cache)?;
            for i in 0..children.Length()? {
                let child = children.GetElement(i)?;
                let area = area(child.CachedBoundingRectangle()?);
                if area.contains(x, y) && !child.CachedIsOffscreen()?.as_bool() {
                    found.push((child, area));
                }
            }
        }
        Ok(found)
    }
}
