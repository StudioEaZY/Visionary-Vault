//! Native windowing helpers for Reference Canvas Mode:
//! opacity, Always on Top, Always on Top of Specific Window, Overlay-Only transparency,
//! click-through mouse transparency with 4-way recovery (Taskbar, Tray, Global Hotkey, Main App),
//! and jitter-free right-click drag positioning.

use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex};

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[derive(Debug, Clone, Default, Serialize)]
pub struct WindowCanvasEntry {
    pub click_through: bool,
    pub opacity: f32,
    pub always_on_top: bool,
    pub pin_target_hwnd: Option<isize>,
    pub overlay_only: bool,
    pub pre_overlay_rect: Option<(i32, i32, i32, i32)>,
}

#[derive(Clone)]
pub struct CanvasWinState {
    inner: Arc<(Mutex<HashMap<String, WindowCanvasEntry>>, Condvar)>,
}

impl Default for CanvasWinState {
    fn default() -> Self {
        Self {
            inner: Arc::new((Mutex::new(HashMap::new()), Condvar::new())),
        }
    }
}

impl CanvasWinState {
    pub fn update<F: FnOnce(&mut WindowCanvasEntry)>(&self, label: &str, f: F) -> WindowCanvasEntry {
        let mut out = WindowCanvasEntry {
            opacity: 1.0,
            ..Default::default()
        };
        if let Ok(mut map) = self.inner.0.lock() {
            let entry = map.entry(label.to_string()).or_insert_with(|| WindowCanvasEntry {
                opacity: 1.0,
                ..Default::default()
            });
            f(entry);
            out = entry.clone();
            self.inner.1.notify_all();
        }
        out
    }

    pub fn is_click_through(&self, label: &str) -> bool {
        self.inner
            .0
            .lock()
            .ok()
            .and_then(|m| m.get(label).map(|e| e.click_through))
            .unwrap_or(false)
    }

    pub fn any_click_through(&self) -> bool {
        self.inner
            .0
            .lock()
            .ok()
            .map(|m| m.values().any(|e| e.click_through))
            .unwrap_or(false)
    }

    pub fn clear_all_click_through(&self, app: &AppHandle, reason: &str) -> Vec<String> {
        let mut cleared = Vec::new();
        if let Ok(mut map) = self.inner.0.lock() {
            for (label, entry) in map.iter_mut() {
                if entry.click_through {
                    entry.click_through = false;
                    cleared.push(label.clone());
                }
            }
        }
        for label in &cleared {
            if let Some(win) = app.get_webview_window(label) {
                let _ = win.set_ignore_cursor_events(false);
                let _ = win.set_focus();
            }
            let _ = app.emit(
                "vvault://canvas-click-through-changed",
                json!({ "label": label, "enabled": false, "reason": reason }),
            );
        }
        cleared
    }

    pub fn reset_all_opacity(&self, app: &AppHandle) {
        let mut labels = Vec::new();
        if let Ok(mut map) = self.inner.0.lock() {
            for (label, entry) in map.iter_mut() {
                entry.opacity = 1.0;
                labels.push(label.clone());
            }
        }
        for label in labels {
            if let Some(win) = app.get_webview_window(&label) {
                let _ = apply_window_opacity(&win, 1.0);
            }
            let _ = app.emit(
                "vvault://canvas-opacity-changed",
                json!({ "label": label, "opacity": 1.0 }),
            );
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct OpenOsWindowInfo {
    pub hwnd: isize,
    pub title: String,
    pub pid: u32,
}

#[cfg(target_os = "windows")]
mod win32 {
    use super::OpenOsWindowInfo;
    use std::ffi::c_void;
    use tauri::WebviewWindow;

    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_LAYERED: isize = 0x0008_0000;
    const WS_EX_TOOLWINDOW: isize = 0x0000_0080;
    const LWA_ALPHA: u32 = 0x0000_0002;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const SM_XVIRTUALSCREEN: i32 = 76;
    const SM_YVIRTUALSCREEN: i32 = 77;
    const SM_CXVIRTUALSCREEN: i32 = 78;
    const SM_CYVIRTUALSCREEN: i32 = 79;
    const HWND_TOPMOST: isize = -1;
    const HWND_NOTOPMOST: isize = -2;
    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;
    const MOD_NOREPEAT: u32 = 0x4000;
    const WM_HOTKEY: u32 = 0x0312;
    const VK_T: u32 = 0x54;

    #[repr(C)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    struct Msg {
        hwnd: isize,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt: Point,
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetWindowLongPtrW(hwnd: isize, n_index: i32) -> isize;
        fn SetWindowLongPtrW(hwnd: isize, n_index: i32, dw_new_long: isize) -> isize;
        fn SetLayeredWindowAttributes(hwnd: isize, cr_key: u32, b_alpha: u8, dw_flags: u32) -> i32;
        fn SetWindowPos(
            hwnd: isize,
            hwnd_insert_after: isize,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            u_flags: u32,
        ) -> i32;
        fn GetWindowRect(hwnd: isize, lp_rect: *mut Rect) -> i32;
        fn GetSystemMetrics(n_index: i32) -> i32;
        fn GetForegroundWindow() -> isize;
        fn IsWindow(hwnd: isize) -> i32;
        fn IsWindowVisible(hwnd: isize) -> i32;
        fn GetWindowTextW(hwnd: isize, lp_string: *mut u16, n_max_count: i32) -> i32;
        fn GetWindowTextLengthW(hwnd: isize) -> i32;
        fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
        fn EnumWindows(
            lp_enum_func: unsafe extern "system" fn(isize, isize) -> i32,
            l_param: isize,
        ) -> i32;
        fn RegisterHotKey(hwnd: isize, id: i32, fs_modifiers: u32, vk: u32) -> i32;
        fn GetMessageW(lp_msg: *mut Msg, hwnd: isize, w_msg_filter_min: u32, w_msg_filter_max: u32) -> i32;
    }

    pub fn window_hwnd(win: &WebviewWindow) -> Option<isize> {
        win.hwnd().ok().map(|h| h.0 as isize)
    }

    pub fn set_opacity(win: &WebviewWindow, opacity: f32) -> Result<(), String> {
        let hwnd = window_hwnd(win).ok_or_else(|| "missing HWND".to_string())?;
        let alpha = (opacity.clamp(0.15, 1.0) * 255.0).round() as u8;
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            if (ex & WS_EX_LAYERED) == 0 {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | WS_EX_LAYERED);
            }
            if SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA) == 0 {
                return Err("SetLayeredWindowAttributes failed".into());
            }
        }
        Ok(())
    }

    pub fn set_pos(win: &WebviewWindow, x: i32, y: i32) -> Result<(), String> {
        let hwnd = window_hwnd(win).ok_or_else(|| "missing HWND".to_string())?;
        unsafe {
            SetWindowPos(hwnd, 0, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
        Ok(())
    }

    pub fn get_pos(win: &WebviewWindow) -> Result<(i32, i32), String> {
        let hwnd = window_hwnd(win).ok_or_else(|| "missing HWND".to_string())?;
        let mut rect = Rect {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        unsafe {
            if GetWindowRect(hwnd, &mut rect) == 0 {
                return Err("GetWindowRect failed".into());
            }
        }
        Ok((rect.left, rect.top))
    }

    pub fn get_rect(win: &WebviewWindow) -> Result<(i32, i32, i32, i32), String> {
        let hwnd = window_hwnd(win).ok_or_else(|| "missing HWND".to_string())?;
        let mut rect = Rect {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        unsafe {
            if GetWindowRect(hwnd, &mut rect) == 0 {
                return Err("GetWindowRect failed".into());
            }
        }
        Ok((rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top))
    }

    pub fn set_virtual_desktop_overlay(win: &WebviewWindow) -> Result<(), String> {
        let hwnd = window_hwnd(win).ok_or_else(|| "missing HWND".to_string())?;
        unsafe {
            let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
            if vw <= 0 || vh <= 0 {
                return Err("invalid virtual screen bounds".into());
            }
            SetWindowPos(hwnd, HWND_TOPMOST, vx, vy, vw, vh, SWP_SHOWWINDOW);
        }
        Ok(())
    }

    pub fn restore_rect(win: &WebviewWindow, rect: (i32, i32, i32, i32)) -> Result<(), String> {
        let hwnd = window_hwnd(win).ok_or_else(|| "missing HWND".to_string())?;
        unsafe {
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                rect.0,
                rect.1,
                rect.2.max(200),
                rect.3.max(150),
                SWP_SHOWWINDOW,
            );
        }
        Ok(())
    }

    pub fn set_topmost_noactivate(win: &WebviewWindow, topmost: bool) {
        if let Some(hwnd) = window_hwnd(win) {
            unsafe {
                let z = if topmost { HWND_TOPMOST } else { HWND_NOTOPMOST };
                SetWindowPos(hwnd, z, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        }
    }

    pub fn is_window_valid(hwnd: isize) -> bool {
        unsafe { IsWindow(hwnd) != 0 }
    }

    pub fn foreground_hwnd() -> isize {
        unsafe { GetForegroundWindow() }
    }

    struct EnumCtx {
        exclude_hwnd: isize,
        out: Vec<OpenOsWindowInfo>,
    }

    unsafe extern "system" fn enum_proc(hwnd: isize, lparam: isize) -> i32 {
        let ctx = &mut *(lparam as *mut c_void as *mut EnumCtx);
        if hwnd == ctx.exclude_hwnd {
            return 1;
        }
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if (ex & WS_EX_TOOLWINDOW) != 0 {
            return 1;
        }
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return 1;
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, buf.as_mut_ptr(), len + 1);
        if copied <= 0 {
            return 1;
        }
        let title = String::from_utf16_lossy(&buf[..copied as usize]).trim().to_string();
        if title.is_empty() || title == "Program Manager" || title == "Windows Input Experience" {
            return 1;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        ctx.out.push(OpenOsWindowInfo { hwnd, title, pid });
        1
    }

    pub fn list_windows(exclude_hwnd: isize) -> Vec<OpenOsWindowInfo> {
        let mut ctx = EnumCtx {
            exclude_hwnd,
            out: Vec::new(),
        };
        unsafe {
            EnumWindows(enum_proc, (&mut ctx as *mut EnumCtx) as isize);
        }
        ctx.out.sort_by_key(|a| a.title.to_lowercase());
        ctx.out
    }

    pub fn spawn_global_hotkey<F: Fn() + Send + 'static>(on_trigger: F) {
        std::thread::Builder::new()
            .name("vvault-canvas-hotkey".into())
            .spawn(move || unsafe {
                if RegisterHotKey(0, 1, MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, VK_T) == 0 {
                    return;
                }
                let mut msg = Msg {
                    hwnd: 0,
                    message: 0,
                    w_param: 0,
                    l_param: 0,
                    time: 0,
                    pt: Point { x: 0, y: 0 },
                };
                while GetMessageW(&mut msg, 0, 0, 0) > 0 {
                    if msg.message == WM_HOTKEY && msg.w_param == 1 {
                        on_trigger();
                    }
                }
            })
            .ok();
    }
}

pub fn apply_window_opacity(win: &WebviewWindow, opacity: f32) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        win32::set_opacity(win, opacity)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (win, opacity);
        Ok(())
    }
}

pub fn apply_window_pos(win: &WebviewWindow, x: i32, y: i32) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        win32::set_pos(win, x, y)
    }
    #[cfg(not(target_os = "windows"))]
    {
        win.set_position(tauri::PhysicalPosition::new(x, y))
            .map_err(|e| e.to_string())
    }
}

pub fn read_window_pos(win: &WebviewWindow) -> Result<(i32, i32), String> {
    #[cfg(target_os = "windows")]
    {
        win32::get_pos(win)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let pos = win.outer_position().map_err(|e| e.to_string())?;
        Ok((pos.x, pos.y))
    }
}

pub fn apply_overlay_virtual_bounds(
    win: &WebviewWindow,
    enabled: bool,
    saved_rect: Option<(i32, i32, i32, i32)>,
) -> Option<(i32, i32, i32, i32)> {
    #[cfg(target_os = "windows")]
    {
        if enabled {
            let prev = saved_rect.or_else(|| win32::get_rect(win).ok());
            let _ = win32::set_virtual_desktop_overlay(win);
            prev
        } else {
            if let Some(rect) = saved_rect {
                let _ = win32::restore_rect(win, rect);
            }
            None
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (win, enabled, saved_rect);
        None
    }
}

pub fn list_open_os_windows(app: &AppHandle) -> Vec<OpenOsWindowInfo> {
    #[cfg(target_os = "windows")]
    {
        let exclude = app
            .get_webview_window("main")
            .and_then(|w| win32::window_hwnd(&w))
            .unwrap_or(0);
        win32::list_windows(exclude)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Vec::new()
    }
}

pub fn start_background_helpers(app: AppHandle, state: CanvasWinState) {
    #[cfg(target_os = "windows")]
    {
        let hk_app = app.clone();
        let hk_state = state.clone();
        win32::spawn_global_hotkey(move || {
            hk_state.clear_all_click_through(&hk_app, "global_hotkey");
        });

        let watch_state = state.clone();
        std::thread::Builder::new()
            .name("vvault-canvas-pin-watcher".into())
            .spawn(move || {
                let mut last_topmost: HashMap<String, bool> = HashMap::new();
                loop {
                    let targets = {
                        let guard = match watch_state.inner.0.lock() {
                            Ok(g) => g,
                            Err(_) => return,
                        };
                        let active: Vec<(String, isize)> = guard
                            .iter()
                            .filter_map(|(k, v)| v.pin_target_hwnd.map(|h| (k.clone(), h)))
                            .collect();
                        if active.is_empty() {
                            drop(watch_state.inner.1.wait(guard));
                            continue;
                        }
                        active
                    };

                    let fg = win32::foreground_hwnd();
                    for (label, target_hwnd) in targets {
                        let Some(win) = app.get_webview_window(&label) else {
                            continue;
                        };
                        if !win32::is_window_valid(target_hwnd) {
                            watch_state.update(&label, |e| {
                                e.pin_target_hwnd = None;
                            });
                            win32::set_topmost_noactivate(&win, false);
                            last_topmost.remove(&label);
                            let _ = app.emit(
                                "vvault://canvas-pin-cleared",
                                json!({ "label": label, "reason": "target_closed" }),
                            );
                            continue;
                        }
                        let self_hwnd = win32::window_hwnd(&win).unwrap_or(0);
                        let should_top = fg == target_hwnd || fg == self_hwnd;
                        if last_topmost.get(&label).copied() != Some(should_top) {
                            win32::set_topmost_noactivate(&win, should_top);
                            last_topmost.insert(label, should_top);
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(200));
                }
            })
            .ok();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, state);
    }
}
