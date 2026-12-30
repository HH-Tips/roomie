use std::ffi::c_void;
use std::mem::size_of;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, GlobalFree, ERROR_ALREADY_EXISTS, HANDLE, HGLOBAL, HWND, POINT,
    RECT, WAIT_OBJECT_0,
};
use windows_sys::Win32::Graphics::Dwm::DwmSetWindowAttribute;
use windows_sys::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows_sys::Win32::Media::Multimedia::mciSendStringW;
use windows_sys::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    SetClipboardData,
};
use windows_sys::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
};
use windows_sys::Win32::System::Ole::CF_UNICODETEXT;
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
    HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ,
};
use windows_sys::Win32::System::Threading::{
    CreateEventW, CreateMutexW, GetCurrentProcessId, GetCurrentThreadId, OpenEventW, SetEvent,
    WaitForMultipleObjects, EVENT_MODIFY_STATE, INFINITE,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, MOD_WIN,
};
use windows_sys::Win32::UI::Shell::SHQueryUserNotificationState;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AllowSetForegroundWindow, GetCursorPos, GetDesktopWindow, GetForegroundWindow, GetMessageW,
    GetShellWindow, GetWindowLongW, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsWindow, PostThreadMessageW, SetWindowLongW, SetWindowPos,
    ASFW_ANY, GWL_EXSTYLE, HWND_NOTOPMOST, HWND_TOPMOST, MSG, SWP_FRAMECHANGED, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE, WM_HOTKEY, WM_QUIT, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};

use crate::error::{AppError, AppResult};
use crate::platform::{
    compute_collapsed_handle_rect, compute_top_drawer_size,
    is_quns_fullscreen_state, is_rect_covering_monitor, parse_hotkey_spec,
    position_top_center_with_width, resize_and_center_top_edge, resolve_target_monitor,
    safe_scale_factor, win32_virtual_key, ActiveWindowBackend, AudioRecorderBackend,
    AutostartBackend, ClipboardBackend, FolderPickerBackend, GlobalHotkeyBackend, KeyringBackend,
    NotificationBackend, OverlayBackend, PlatformOverlay, ScreenshotBackend, TerminalLauncher,
    DRAWER_CLOSE_ANIMATION_MS, KEYRING_SERVICE,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Applica gli stili estesi Win32 per l'overlay (`WS_EX_TOOLWINDOW` e `WS_EX_NOACTIVATE` quando collassato).
fn apply_win32_overlay_styles(hwnd: HWND, is_open: bool, keep_topmost: bool) {
    if hwnd.is_null() {
        return;
    }
    // SAFETY: `hwnd` è un handle di finestra valido fornito da Tauri; modifichiamo solo flag `GWL_EXSTYLE`.
    unsafe {
        let current = GetWindowLongW(hwnd, GWL_EXSTYLE);
        let mut next = current | (WS_EX_TOOLWINDOW as i32);
        if is_open {
            next &= !(WS_EX_NOACTIVATE as i32);
        } else {
            next |= WS_EX_NOACTIVATE as i32;
        }
        if next != current {
            SetWindowLongW(hwnd, GWL_EXSTYLE, next);
        }
        let z_insert_after = if keep_topmost {
            HWND_TOPMOST
        } else {
            HWND_NOTOPMOST
        };
        SetWindowPos(
            hwnd,
            z_insert_after,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

/// Rimuove ombra DWM, bordo sottile e angoli arrotondati di sistema: il widget è
/// flottante e disegna da sé bordi/ombre nel frontend (finestra trasparente).
fn strip_win32_window_chrome(hwnd: HWND) {
    if hwnd.is_null() {
        return;
    }
    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWCP_DONOTROUND: i32 = 1;
    const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;
    // SAFETY: `hwnd` valido; i puntatori riferiscono variabili locali di dimensione corretta.
    // Gli errori (es. Windows 10 senza questi attributi) sono ignorati intenzionalmente.
    unsafe {
        let corner = DWMWCP_DONOTROUND;
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner as *const i32 as *const c_void,
            size_of::<i32>() as u32,
        );
        let color = DWMWA_COLOR_NONE;
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &color as *const u32 as *const c_void,
            size_of::<u32>() as u32,
        );
    }
}

struct HandleHotState {
    /// Rettangolo `(x, y, w, h)` relativo alla finestra (in pixel fisici) che intercetta il cursore quando il drawer è collassato.
    hot_rect: Mutex<Option<(i32, i32, i32, i32)>>,
    ignoring: AtomicBool,
}

impl Default for HandleHotState {
    fn default() -> Self {
        Self {
            hot_rect: Mutex::new(None),
            ignoring: AtomicBool::new(false),
        }
    }
}

/// Aggiorna la modalità click-through Win32 tramite `set_ignore_cursor_events` + polling del cursore.
/// Non usa `SetWindowRgn`, che su finestre trasparenti WebView2 rompe la composizione alpha DWM
/// (causando un rettangolo bianco opaco e tagliando la pillola dell'handle collassato).
fn apply_win32_input_region(
    window: &tauri::WebviewWindow,
    is_open: bool,
    keep_topmost: bool,
    shared: &HandleHotState,
) -> AppResult<()> {
    let hwnd = window
        .hwnd()
        .map_err(|e| AppError::Platform(e.to_string()))?
        .0 as HWND;
    if hwnd.is_null() {
        return Ok(());
    }

    // SAFETY: `hwnd` è valido; passare `null_mut()` azzera eventuali regioni residue senza allocare GDI.
    unsafe {
        windows_sys::Win32::Graphics::Gdi::SetWindowRgn(hwnd, core::ptr::null_mut(), 1);
    }

    if is_open {
        if let Ok(mut guard) = shared.hot_rect.lock() {
            *guard = None;
        }
        let _ = window.set_ignore_cursor_events(false);
        shared.ignoring.store(false, Ordering::Relaxed);
    } else {
        let scale = window
            .scale_factor()
            .ok()
            .map(safe_scale_factor)
            .unwrap_or(1.0);
        let win_phys_w = window
            .outer_size()
            .ok()
            .map(|s| s.width as i32)
            .unwrap_or_else(|| {
                (f64::from(crate::platform::COLLAPSED_HANDLE_WIDTH_PX) * scale).round() as i32
            });
        let rect = compute_collapsed_handle_rect(win_phys_w, scale);
        if let Ok(mut guard) = shared.hot_rect.lock() {
            *guard = Some(rect);
        }
        let _ = window.set_ignore_cursor_events(true);
        shared.ignoring.store(true, Ordering::Relaxed);
    }

    // Ri-applica sempre `WS_EX_TOOLWINDOW` / `WS_EX_NOACTIVATE` dopo `set_ignore_cursor_events`,
    // perché tao ricalcola `GWL_EXSTYLE` quando aggiorna il flag ignore-cursor.
    apply_win32_overlay_styles(hwnd, is_open, keep_topmost);
    Ok(())
}

/// Ritorna `true` se la finestra in primo piano copre interamente il proprio monitor
/// (fallback per giochi/browser borderless fullscreen non segnalati da `SHQueryUserNotificationState`).
fn is_foreground_window_borderless_fullscreen() -> bool {
    // SAFETY: chiamate read-only Win32 con controlli su handle nulli e processo corrente.
    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() || fg == GetDesktopWindow() || fg == GetShellWindow() {
            return false;
        }
        let mut fg_pid: u32 = 0;
        GetWindowThreadProcessId(fg, &mut fg_pid);
        if fg_pid == 0 || fg_pid == GetCurrentProcessId() {
            return false;
        }

        let mut win_rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetWindowRect(fg, &mut win_rect) == 0 {
            return false;
        }

        let mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        if mon.is_null() {
            return false;
        }
        let mut mi = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            rcMonitor: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            rcWork: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            dwFlags: 0,
        };
        if GetMonitorInfoW(mon, &mut mi) == 0 {
            return false;
        }

        is_rect_covering_monitor(
            (win_rect.left, win_rect.top, win_rect.right, win_rect.bottom),
            (
                mi.rcMonitor.left,
                mi.rcMonitor.top,
                mi.rcMonitor.right,
                mi.rcMonitor.bottom,
            ),
        )
    }
}

/// Implementazione Windows 10/11 (topmost + tool window + click-through via `set_ignore_cursor_events`
/// e hit test del cursore sulla zona handle + rilevazione fullscreen).
/// Non usa `SetWindowRgn` per preservare la trasparenza alpha di WebView2.
/// Nota: da compilare e verificare su target Windows.
pub struct WindowsOverlay {
    drawer_open: Arc<AtomicBool>,
    applied_open: Arc<AtomicBool>,
    input_region_gen: Arc<AtomicU64>,
    normal_window_active: Arc<AtomicBool>,
    fullscreen_suppressed: Arc<AtomicBool>,
    dialog_lowered: Arc<AtomicBool>,
    hot: Arc<HandleHotState>,
    poller_started: AtomicBool,
}

impl Default for WindowsOverlay {
    fn default() -> Self {
        Self {
            drawer_open: Arc::new(AtomicBool::new(true)),
            applied_open: Arc::new(AtomicBool::new(true)),
            input_region_gen: Arc::new(AtomicU64::new(0)),
            normal_window_active: Arc::new(AtomicBool::new(false)),
            fullscreen_suppressed: Arc::new(AtomicBool::new(false)),
            dialog_lowered: Arc::new(AtomicBool::new(false)),
            hot: Arc::new(HandleHotState::default()),
            poller_started: AtomicBool::new(false),
        }
    }
}

fn spawn_cursor_poller(
    window: tauri::WebviewWindow,
    hwnd_raw: isize,
    drawer_open: Arc<AtomicBool>,
    normal_window_active: Arc<AtomicBool>,
    fullscreen_suppressed: Arc<AtomicBool>,
    dialog_lowered: Arc<AtomicBool>,
    hot: Arc<HandleHotState>,
) {
    let _ = std::thread::Builder::new()
        .name("roomie-win32-cursor-poll".into())
        .spawn(move || {
            let hwnd = hwnd_raw as HWND;
            loop {
                std::thread::sleep(Duration::from_millis(40));

                // SAFETY: chiamata read-only Win32 per fermare il thread se la finestra è stata distrutta.
                if unsafe { IsWindow(hwnd) } == 0 {
                    break;
                }

                if normal_window_active.load(Ordering::Relaxed)
                    || drawer_open.load(Ordering::Relaxed)
                {
                    continue;
                }

                if fullscreen_suppressed.load(Ordering::Acquire) {
                    if !hot.ignoring.load(Ordering::Relaxed) {
                        hot.ignoring.store(true, Ordering::Relaxed);
                        let win_cb = window.clone();
                        let hwnd_val = hwnd_raw;
                        let _ = window.run_on_main_thread(move || {
                            let _ = win_cb.set_ignore_cursor_events(true);
                            let _ = win_cb.set_always_on_top(false);
                            apply_win32_overlay_styles(hwnd_val as HWND, false, false);
                        });
                    }
                    continue;
                }

                let mut pt = POINT { x: 0, y: 0 };
                let mut rect = RECT {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                };
                // SAFETY: `pt` e `rect` sono variabili locali valide; `hwnd` è verificato vivo sopra.
                let ok = unsafe {
                    GetCursorPos(&mut pt) != 0 && GetWindowRect(hwnd, &mut rect) != 0
                };
                if !ok {
                    continue;
                }

                let maybe_rect = match hot.hot_rect.lock() {
                    Ok(g) => *g,
                    Err(_) => continue,
                };
                let Some((x, y, w, h)) = maybe_rect else {
                    continue;
                };

                let inside = pt.x >= rect.left + x
                    && pt.x < rect.left + x + w
                    && pt.y >= rect.top + y
                    && pt.y < rect.top + y + h;
                let want_ignore = !inside;

                if want_ignore != hot.ignoring.load(Ordering::Relaxed) {
                    let keep_topmost = !dialog_lowered.load(Ordering::Acquire);
                    hot.ignoring.store(want_ignore, Ordering::Relaxed);
                    let win_cb = window.clone();
                    let hwnd_val = hwnd_raw;
                    let _ = window.run_on_main_thread(move || {
                        let _ = win_cb.set_ignore_cursor_events(want_ignore);
                        apply_win32_overlay_styles(hwnd_val as HWND, false, keep_topmost);
                    });
                }
            }
        });
}

impl WindowsOverlay {
    fn configure_as_normal_window(
        &self,
        window: &tauri::WebviewWindow,
        _initial_height_px: u16,
    ) -> AppResult<()> {
        self.input_region_gen.fetch_add(1, Ordering::AcqRel);
        self.normal_window_active.store(true, Ordering::Release);
        self.applied_open.store(true, Ordering::Release);
        let _ = window.set_ignore_cursor_events(false);
        self.hot.ignoring.store(false, Ordering::Relaxed);
        if let Ok(mut guard) = self.hot.hot_rect.lock() {
            *guard = None;
        }
        Ok(())
    }
    fn sync_overlay_interaction(&self, window: &tauri::WebviewWindow) -> AppResult<()> {
        if self.normal_window_active.load(Ordering::Acquire) {
            return Ok(());
        }
        self.input_region_gen.fetch_add(1, Ordering::AcqRel);
        let is_open = self.drawer_open.load(Ordering::Relaxed);
        self.applied_open.store(is_open, Ordering::Release);
        let fullscreen_suppressed = self.fullscreen_suppressed.load(Ordering::Acquire);
        let dialog_lowered = self.dialog_lowered.load(Ordering::Acquire);
        let should_lower = dialog_lowered || (!is_open && fullscreen_suppressed);
        let keep_topmost = !should_lower;
        let _ = window.set_always_on_top(keep_topmost);
        apply_win32_input_region(window, is_open, keep_topmost, &self.hot)
    }
}

impl PlatformOverlay for WindowsOverlay {
    fn backend(&self) -> OverlayBackend {
        if self.normal_window_active.load(Ordering::Acquire) {
            OverlayBackend::NormalWindow
        } else {
            OverlayBackend::WindowsTopmost
        }
    }

    fn supports_anchored_drawer(&self) -> bool {
        true
    }

    fn can_anchor_drawer(&self) -> bool {
        true
    }

    fn prepare_window_recreate(&self, prefer_normal_window: bool) {
        self.input_region_gen.fetch_add(1, Ordering::AcqRel);
        self.normal_window_active
            .store(prefer_normal_window, Ordering::Release);
        self.applied_open
            .store(self.drawer_open.load(Ordering::Acquire), Ordering::Release);
        self.hot.ignoring.store(false, Ordering::Relaxed);
        self.poller_started.store(false, Ordering::Relaxed);
        if let Ok(mut guard) = self.hot.hot_rect.lock() {
            *guard = None;
        }
    }

    fn configure_window(
        &self,
        window: &tauri::WebviewWindow,
        initial_height_px: u16,
        prefer_normal_window: bool,
    ) -> AppResult<()> {
        if prefer_normal_window {
            return self.configure_as_normal_window(window, initial_height_px);
        }
        self.normal_window_active.store(false, Ordering::Release);
        self.configure_top_edge_window(window, initial_height_px)
    }

    fn apply_window_mode(
        &self,
        window: &tauri::WebviewWindow,
        prefer_normal_window: bool,
        height_px: u16,
    ) -> AppResult<bool> {
        let already_normal = self.normal_window_active.load(Ordering::Acquire);
        if already_normal == prefer_normal_window {
            return Ok(true);
        }
        if prefer_normal_window {
            self.configure_as_normal_window(window, height_px)?;
        } else {
            self.normal_window_active.store(false, Ordering::Release);
            let _ = window.set_decorations(false);
            let _ = window.set_resizable(false);
            self.configure_top_edge_window(window, height_px)?;
        }
        Ok(true)
    }

    fn configure_top_edge_window(
        &self,
        window: &tauri::WebviewWindow,
        initial_height_px: u16,
    ) -> AppResult<()> {
        let sized = resize_and_center_top_edge(window, initial_height_px)?;
        let _ = window.set_shadow(false);
        if let Ok(h) = window.hwnd() {
            strip_win32_window_chrome(h.0 as HWND);
        }
        let is_open = self.drawer_open.load(Ordering::Relaxed);
        self.input_region_gen.fetch_add(1, Ordering::AcqRel);
        self.applied_open.store(is_open, Ordering::Release);
        let fullscreen_suppressed = self.fullscreen_suppressed.load(Ordering::Acquire);
        let dialog_lowered = self.dialog_lowered.load(Ordering::Acquire);
        let keep_topmost = !(dialog_lowered || (!is_open && fullscreen_suppressed));
        window
            .set_always_on_top(keep_topmost)
            .map_err(|e| AppError::Platform(e.to_string()))?;
        window
            .set_skip_taskbar(true)
            .map_err(|e| AppError::Platform(e.to_string()))?;
        let _ = window.set_visible_on_all_workspaces(true);
        window.show().map_err(|e| AppError::Platform(e.to_string()))?;
        let _ = position_top_center_with_width(window, sized.map(|(w, _)| w));
        let _ = apply_win32_input_region(window, is_open, keep_topmost, &self.hot);

        if let Ok(h) = window.hwnd() {
            let hwnd_raw = h.0 as isize;
            if hwnd_raw != 0 && !self.poller_started.swap(true, Ordering::Relaxed) {
                spawn_cursor_poller(
                    window.clone(),
                    hwnd_raw,
                    Arc::clone(&self.drawer_open),
                    Arc::clone(&self.normal_window_active),
                    Arc::clone(&self.fullscreen_suppressed),
                    Arc::clone(&self.dialog_lowered),
                    Arc::clone(&self.hot),
                );
            }
        }
        Ok(())
    }

    fn set_drawer_input_region(
        &self,
        window: &tauri::WebviewWindow,
        is_open: bool,
    ) -> AppResult<()> {
        if self.normal_window_active.load(Ordering::Acquire) {
            return Ok(());
        }
        let was_open = self.drawer_open.swap(is_open, Ordering::AcqRel);
        let gen = self
            .input_region_gen
            .fetch_add(1, Ordering::AcqRel)
            .wrapping_add(1);

        if is_open {
            // Se riaperto prima che scada il timer di collasso, non riapplicare stili Win32.
            if self.applied_open.load(Ordering::Acquire) {
                return Ok(());
            }
            return self.sync_overlay_interaction(window);
        }

        if !was_open && !self.applied_open.load(Ordering::Acquire) {
            return Ok(());
        }

        // Ritarda stili Win32 e click-through finché lo scorrimento CSS di chiusura è completato.
        let win = window.clone();
        let input_region_gen = Arc::clone(&self.input_region_gen);
        let normal_window_active = Arc::clone(&self.normal_window_active);
        let drawer_open = Arc::clone(&self.drawer_open);
        let applied_open = Arc::clone(&self.applied_open);
        let fullscreen_suppressed = Arc::clone(&self.fullscreen_suppressed);
        let dialog_lowered = Arc::clone(&self.dialog_lowered);
        let hot = Arc::clone(&self.hot);

        let _ = std::thread::Builder::new()
            .name("roomie-win32-collapse-delay".into())
            .spawn(move || {
                std::thread::sleep(Duration::from_millis(DRAWER_CLOSE_ANIMATION_MS));
                if input_region_gen.load(Ordering::Acquire) != gen
                    || normal_window_active.load(Ordering::Acquire)
                    || drawer_open.load(Ordering::Acquire)
                {
                    return;
                }
                applied_open.store(false, Ordering::Release);
                let keep_topmost = !(dialog_lowered.load(Ordering::Acquire)
                    || fullscreen_suppressed.load(Ordering::Acquire));
                let win_cb = win.clone();
                let hot_cb = Arc::clone(&hot);
                let _ = win.run_on_main_thread(move || {
                    let _ = win_cb.set_always_on_top(keep_topmost);
                    let _ = apply_win32_input_region(&win_cb, false, keep_topmost, &hot_cb);
                });
            });
        Ok(())
    }

    fn set_dialog_overlay_lowered(
        &self,
        window: &tauri::WebviewWindow,
        lowered: bool,
    ) -> AppResult<()> {
        if self.normal_window_active.load(Ordering::Acquire) {
            return Ok(());
        }
        self.dialog_lowered.store(lowered, Ordering::Release);
        self.sync_overlay_interaction(window)
    }

    fn set_fullscreen_suppressed(
        &self,
        window: &tauri::WebviewWindow,
        suppressed: bool,
    ) -> AppResult<()> {
        let prev = self.fullscreen_suppressed.swap(suppressed, Ordering::AcqRel);
        if self.normal_window_active.load(Ordering::Acquire)
            || self.drawer_open.load(Ordering::Relaxed)
            || prev == suppressed
        {
            return Ok(());
        }
        self.sync_overlay_interaction(window)
    }

    fn sync_window_geometry(&self, window: &tauri::WebviewWindow, height_px: u16) -> AppResult<()> {
        if self.normal_window_active.load(Ordering::Acquire) {
            return Ok(());
        }
        let Some(monitor) = resolve_target_monitor(window) else {
            return Ok(());
        };
        let scale = safe_scale_factor(monitor.scale_factor());
        let mon_size = monitor.size();
        let (target_w, target_h) = compute_top_drawer_size(
            mon_size.width as f64 / scale,
            mon_size.height as f64 / scale,
            height_px,
        );

        let needs_resize = match window.outer_size() {
            Ok(size) => {
                let curr_w = size.width as f64 / scale;
                let curr_h = size.height as f64 / scale;
                (curr_w - target_w).abs() > 2.0 || (curr_h - target_h).abs() > 2.0
            }
            Err(_) => true,
        };

        if needs_resize {
            let _ = resize_and_center_top_edge(window, height_px)?;
            let _ = self.sync_overlay_interaction(window);
        }
        Ok(())
    }

    fn is_fullscreen_active(&self) -> bool {
        let mut state: i32 = 0;
        // SAFETY: `SHQueryUserNotificationState` scrive uno stato intero valido quando restituisce `S_OK` (>= 0).
        let hr = unsafe { SHQueryUserNotificationState(&mut state) };
        if hr >= 0 && is_quns_fullscreen_state(state) {
            return true;
        }
        is_foreground_window_borderless_fullscreen()
    }

    fn focus_window(
        &self,
        window: &tauri::WebviewWindow,
        _activation_token: Option<&str>,
    ) -> AppResult<()> {
        let win = window.clone();
        let is_normal = self.is_normal_window();
        window
            .run_on_main_thread(move || {
                let _ = win.unminimize();
                if is_normal || !win.is_visible().unwrap_or(false) {
                    let _ = win.show();
                }
                let _ = win.set_focus();
            })
            .map_err(|e| AppError::Platform(e.to_string()))
    }
}

const SINGLE_INSTANCE_MUTEX_NAME: &str = "Local\\app.roomie.desktop.single_instance.mutex";
const SINGLE_INSTANCE_EVENT_NAME: &str = "Local\\app.roomie.desktop.single_instance.activate";

struct WindowsSingleInstanceInner {
    mutex_raw: isize,
    activate_raw: isize,
    stop_raw: isize,
    thread: Option<std::thread::JoinHandle<()>>,
}

struct WindowsSingleInstanceGuard {
    dispatcher: Arc<crate::platform::SingleInstanceDispatcher>,
    inner: Mutex<Option<WindowsSingleInstanceInner>>,
}

impl crate::platform::SingleInstanceGuard for WindowsSingleInstanceGuard {
    fn set_activation_handler(&self, handler: crate::platform::SingleInstanceCallback) {
        self.dispatcher.set_handler(handler);
    }

    fn shutdown(&self) {
        let Some(mut inner) = self.inner.lock().ok().and_then(|mut g| g.take()) else {
            return;
        };
        // SAFETY: gli handle restano validi finché il thread worker non termina con `join()`.
        unsafe {
            SetEvent(inner.stop_raw as HANDLE);
        }
        if let Some(handle) = inner.thread.take() {
            let _ = handle.join();
        }
        unsafe {
            CloseHandle(inner.stop_raw as HANDLE);
            CloseHandle(inner.activate_raw as HANDLE);
            CloseHandle(inner.mutex_raw as HANDLE);
        }
    }
}

impl Drop for WindowsSingleInstanceGuard {
    fn drop(&mut self) {
        crate::platform::SingleInstanceGuard::shutdown(self);
    }
}

pub(crate) fn acquire_single_instance(
    activate_existing: bool,
) -> crate::platform::SingleInstanceAcquisition {
    let wide_mutex = to_wide_null(SINGLE_INSTANCE_MUTEX_NAME);
    let wide_event = to_wide_null(SINGLE_INSTANCE_EVENT_NAME);

    // SAFETY: `wide_mutex` è null-terminated e `lpMutexAttributes` è null (non ereditabile dai figli).
    let mutex = unsafe { CreateMutexW(std::ptr::null(), 0, wide_mutex.as_ptr()) };
    if mutex.is_null() {
        eprintln!("roomie: impossibile creare mutex single-instance Win32");
        return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
            crate::platform::NoopSingleInstanceGuard,
        ));
    }

    let last_err = unsafe { GetLastError() };
    if last_err == ERROR_ALREADY_EXISTS {
        unsafe {
            CloseHandle(mutex);
        }
        if activate_existing {
            unsafe {
                AllowSetForegroundWindow(ASFW_ANY);
            }
            for attempt in 0..10 {
                let ev = unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, wide_event.as_ptr()) };
                if !ev.is_null() {
                    unsafe {
                        SetEvent(ev);
                        CloseHandle(ev);
                    }
                    break;
                }
                if attempt + 1 < 10 {
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
        }
        return crate::platform::SingleInstanceAcquisition::Secondary;
    }

    // Event auto-reset condiviso per le richieste di attivazione e manual-reset anonimo per lo shutdown.
    let activate_ev = unsafe { CreateEventW(std::ptr::null(), 0, 0, wide_event.as_ptr()) };
    if activate_ev.is_null() {
        eprintln!("roomie: impossibile creare evento attivazione single-instance Win32");
        unsafe {
            CloseHandle(mutex);
        }
        return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
            crate::platform::NoopSingleInstanceGuard,
        ));
    }
    let stop_ev = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
    if stop_ev.is_null() {
        eprintln!("roomie: impossibile creare evento stop single-instance Win32");
        unsafe {
            CloseHandle(activate_ev);
            CloseHandle(mutex);
        }
        return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
            crate::platform::NoopSingleInstanceGuard,
        ));
    }

    let mutex_raw = mutex as isize;
    let activate_raw = activate_ev as isize;
    let stop_raw = stop_ev as isize;
    let dispatcher = Arc::new(crate::platform::SingleInstanceDispatcher::new());
    let dispatcher_thread = Arc::clone(&dispatcher);

    let thread = match std::thread::Builder::new()
        .name("roomie-single-instance".into())
        .spawn(move || {
            let handles = [stop_raw as HANDLE, activate_raw as HANDLE];
            loop {
                // SAFETY: `handles` contiene handle validi mantenuti vivi finché `join()` non completa.
                let rc = unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) };
                if rc == WAIT_OBJECT_0 {
                    break;
                }
                if rc == WAIT_OBJECT_0 + 1 {
                    dispatcher_thread.dispatch(None);
                    continue;
                }
                break;
            }
        }) {
        Ok(t) => t,
        Err(err) => {
            eprintln!("roomie: impossibile avviare thread single-instance Win32: {err}");
            unsafe {
                CloseHandle(stop_ev);
                CloseHandle(activate_ev);
                CloseHandle(mutex);
            }
            return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
                crate::platform::NoopSingleInstanceGuard,
            ));
        }
    };

    crate::platform::SingleInstanceAcquisition::Primary(Box::new(WindowsSingleInstanceGuard {
        dispatcher,
        inner: Mutex::new(Some(WindowsSingleInstanceInner {
            mutex_raw,
            activate_raw,
            stop_raw,
            thread: Some(thread),
        })),
    }))
}

struct ClipboardGuard;

impl ClipboardGuard {
    fn open_with_retry() -> AppResult<Self> {
        for _ in 0..5 {
            // SAFETY: apre la clipboard di sistema senza legarla a una finestra specifica.
            if unsafe { OpenClipboard(core::ptr::null_mut()) } != 0 {
                return Ok(Self);
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        Err(AppError::Platform(
            "impossibile aprire la clipboard Win32".into(),
        ))
    }
}

impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        // SAFETY: chiamato solo quando `OpenClipboard` ha avuto successo.
        unsafe {
            CloseClipboard();
        }
    }
}

struct GlobalLockGuard {
    handle: HGLOBAL,
    ptr: *mut c_void,
}

impl GlobalLockGuard {
    fn lock(handle: HGLOBAL) -> Option<Self> {
        if handle.is_null() {
            return None;
        }
        // SAFETY: `handle` proviene da `GlobalAlloc` o `GetClipboardData`.
        let ptr = unsafe { GlobalLock(handle) };
        if ptr.is_null() {
            None
        } else {
            Some(Self { handle, ptr })
        }
    }
}

impl Drop for GlobalLockGuard {
    fn drop(&mut self) {
        // SAFETY: sblocca l'handle precedentemente bloccato con `GlobalLock`.
        unsafe {
            GlobalUnlock(self.handle);
        }
    }
}

pub struct WindowsClipboard;

impl ClipboardBackend for WindowsClipboard {
    fn read_text(&self) -> AppResult<String> {
        let _clip = ClipboardGuard::open_with_retry()?;
        // SAFETY: clipboard aperta tramite `ClipboardGuard`; leggiamo solo `CF_UNICODETEXT`.
        unsafe {
            if IsClipboardFormatAvailable(u32::from(CF_UNICODETEXT)) == 0 {
                return Ok(String::new());
            }
            let handle = GetClipboardData(u32::from(CF_UNICODETEXT));
            if handle.is_null() {
                return Ok(String::new());
            }
            let Some(guard) = GlobalLockGuard::lock(handle as HGLOBAL) else {
                return Err(AppError::Platform(
                    "impossibile bloccare la memoria della clipboard Win32".into(),
                ));
            };
            let wide_ptr = guard.ptr as *const u16;
            let max_units = (GlobalSize(handle as HGLOBAL) / size_of::<u16>()).min(8 * 1024 * 1024);
            let raw_slice = core::slice::from_raw_parts(wide_ptr, max_units);
            let len = raw_slice
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(raw_slice.len());
            Ok(String::from_utf16_lossy(&raw_slice[..len]))
        }
    }

    fn write_text(&self, text: &str) -> AppResult<()> {
        let _clip = ClipboardGuard::open_with_retry()?;
        let utf16: Vec<u16> = text.encode_utf16().chain(core::iter::once(0)).collect();
        let bytes_len = utf16.len().saturating_mul(size_of::<u16>());

        // SAFETY: allocazione `GMEM_MOVEABLE`, copia UTF-16 null-terminated e trasferimento ownership
        // al sistema con `SetClipboardData`; liberiamo `hmem` solo se `SetClipboardData` fallisce.
        unsafe {
            if EmptyClipboard() == 0 {
                return Err(AppError::Platform(
                    "EmptyClipboard ha restituito errore".into(),
                ));
            }
            let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes_len);
            if hmem.is_null() {
                return Err(AppError::Platform(
                    "GlobalAlloc ha restituito errore per la clipboard".into(),
                ));
            }
            {
                let Some(guard) = GlobalLockGuard::lock(hmem) else {
                    GlobalFree(hmem);
                    return Err(AppError::Platform(
                        "GlobalLock ha restituito errore per la clipboard".into(),
                    ));
                };
                core::ptr::copy_nonoverlapping(
                    utf16.as_ptr(),
                    guard.ptr as *mut u16,
                    utf16.len(),
                );
            }
            if SetClipboardData(u32::from(CF_UNICODETEXT), hmem as _).is_null() {
                GlobalFree(hmem);
                return Err(AppError::Platform(
                    "SetClipboardData ha restituito errore".into(),
                ));
            }
        }
        Ok(())
    }
}

pub struct WindowsActiveWindow;

impl ActiveWindowBackend for WindowsActiveWindow {
    fn active_window_title(&self) -> AppResult<String> {
        // SAFETY: chiamate read-only Win32 su handle di finestra valido.
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return Err(AppError::Platform("nessuna finestra attiva".into()));
            }
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return Err(AppError::Platform(
                    "titolo finestra attiva vuoto o non disponibile".into(),
                ));
            }
            let mut buf = vec![0u16; (len as usize) + 1];
            let copied = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if copied <= 0 {
                return Err(AppError::Platform(
                    "impossibile leggere il titolo della finestra attiva".into(),
                ));
            }
            Ok(String::from_utf16_lossy(&buf[..copied as usize]))
        }
    }
}

pub struct WindowsNotifications;

fn strip_xml_control_chars(s: &str) -> String {
    s.chars()
        .filter(|&ch| {
            let code = ch as u32;
            code > 0x1F || matches!(ch, '\t' | '\n' | '\r')
        })
        .collect()
}

impl NotificationBackend for WindowsNotifications {
    fn notify(&self, title: &str, body: &str, session_id: Option<&str>) -> AppResult<()> {
        // Invoca WinRT Toast Notification in modo non bloccante passando titolo/corpo via env
        // ed eseguendo l'escape XML tramite SecurityElement per evitare injection.
        let safe_title = strip_xml_control_chars(title);
        let safe_body = strip_xml_control_chars(body);
        let script = r#"
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
$t = [System.Security.SecurityElement]::Escape($env:ROOMIE_NOTIFY_TITLE)
$b = [System.Security.SecurityElement]::Escape($env:ROOMIE_NOTIFY_BODY)
$launchAttr = ''
if ($env:ROOMIE_NOTIFY_SESSION) {
  $s = [System.Security.SecurityElement]::Escape($env:ROOMIE_NOTIFY_SESSION)
  $launchAttr = " launch='roomie://session/$s'"
}
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast$launchAttr><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>")
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('roomie').Show($toast)
"#;
        let mut cmd = Command::new("powershell");
        cmd.creation_flags(CREATE_NO_WINDOW)
            .env("ROOMIE_NOTIFY_TITLE", safe_title)
            .env("ROOMIE_NOTIFY_BODY", safe_body);
        if let Some(sid) = session_id {
            cmd.env("ROOMIE_NOTIFY_SESSION", strip_xml_control_chars(sid));
        } else {
            cmd.env_remove("ROOMIE_NOTIFY_SESSION");
        }
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| AppError::Platform(format!("invio notifica Windows fallito: {e}")))?;
        Ok(())
    }
}

pub struct WindowsKeyring;

impl KeyringBackend for WindowsKeyring {
    fn get_secret(&self, account: &str) -> AppResult<Option<String>> {
        #[cfg(feature = "native-keyring")]
        {
            let entry = keyring::Entry::new(KEYRING_SERVICE, account)
                .map_err(|e| AppError::Keyring(e.to_string()))?;
            match entry.get_password() {
                Ok(secret) => Ok(Some(secret)),
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(e) => Err(AppError::Keyring(e.to_string())),
            }
        }

        #[cfg(not(feature = "native-keyring"))]
        {
            let _ = (KEYRING_SERVICE, account);
            Err(AppError::Keyring(
                "abilitare la feature Cargo 'native-keyring' per Windows Credential Manager".into(),
            ))
        }
    }

    fn set_secret(&self, account: &str, secret: &str) -> AppResult<()> {
        #[cfg(feature = "native-keyring")]
        {
            let entry = keyring::Entry::new(KEYRING_SERVICE, account)
                .map_err(|e| AppError::Keyring(e.to_string()))?;
            entry
                .set_password(secret)
                .map_err(|e| AppError::Keyring(e.to_string()))
        }

        #[cfg(not(feature = "native-keyring"))]
        {
            let _ = (KEYRING_SERVICE, account, secret);
            Err(AppError::Keyring(
                "abilitare la feature Cargo 'native-keyring' per Windows Credential Manager".into(),
            ))
        }
    }

    fn delete_secret(&self, account: &str) -> AppResult<()> {
        #[cfg(feature = "native-keyring")]
        {
            let entry = keyring::Entry::new(KEYRING_SERVICE, account)
                .map_err(|e| AppError::Keyring(e.to_string()))?;
            match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(e) => Err(AppError::Keyring(e.to_string())),
            }
        }

        #[cfg(not(feature = "native-keyring"))]
        {
            let _ = (KEYRING_SERVICE, account);
            Ok(())
        }
    }
}

/// Apre un URL già validato (`http`, `https`, `mailto`) nel browser/handler predefinito Windows.
pub(crate) fn open_external_url(url: &str) -> AppResult<()> {
    Command::new("rundll32")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["url.dll,FileProtocolHandler", url])
        .spawn()
        .map_err(|e| AppError::Platform(format!("impossibile aprire l'URL su Windows: {e}")))?;
    Ok(())
}

/// Apre un file o una cartella locale già validati con il gestore predefinito Windows.
pub(crate) fn open_local_path(path: &Path) -> AppResult<()> {
    let display = path.to_string_lossy();
    let launch_target: std::borrow::Cow<'_, Path> =
        if let Some(stripped) = crate::platform::strip_verbatim_local_drive_prefix(&display) {
            std::borrow::Cow::Owned(PathBuf::from(stripped))
        } else {
            std::borrow::Cow::Borrowed(path)
        };
    Command::new("rundll32")
        .creation_flags(CREATE_NO_WINDOW)
        .arg("url.dll,FileProtocolHandler")
        .arg(launch_target.as_os_str())
        .spawn()
        .map_err(|e| AppError::Platform(format!("impossibile aprire il file su Windows: {e}")))?;
    Ok(())
}

pub struct WindowsLauncher;

impl TerminalLauncher for WindowsLauncher {
    fn open_terminal_with_command(
        &self,
        terminal_cmd: Option<&str>,
        cwd: &Path,
        command: &str,
    ) -> AppResult<()> {
        let encoded = crate::platform::encode_powershell_utf16le_base64(command);
        if let Some(custom) = terminal_cmd.map(str::trim).filter(|s| !s.is_empty()) {
            Command::new(custom)
                .current_dir(cwd)
                .args(["-NoExit", "-EncodedCommand", &encoded])
                .spawn()
                .map_err(|e| AppError::Handoff(format!("avvio terminale '{custom}' fallito: {e}")))?;
            return Ok(());
        }

        let wt_cwd = cwd.to_string_lossy().replace(';', "\\;");
        if Command::new("wt")
            .args([
                "-d",
                &wt_cwd,
                "powershell",
                "-NoExit",
                "-EncodedCommand",
                &encoded,
            ])
            .spawn()
            .is_ok()
        {
            return Ok(());
        }

        Command::new("powershell")
            .current_dir(cwd)
            .args(["-NoExit", "-EncodedCommand", &encoded])
            .spawn()
            .map_err(|e| AppError::Handoff(format!("avvio PowerShell fallito: {e}")))?;
        Ok(())
    }

    fn open_ide_at_path(
        &self,
        ide_cmd: Option<&str>,
        cwd: &Path,
        file: Option<&Path>,
        line: Option<u32>,
    ) -> AppResult<()> {
        let bin = ide_cmd
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("code");
        let mut cmd = Command::new(bin);
        crate::platform::hide_console_window(&mut cmd);
        cmd.arg(cwd);
        if let Some(target_file) = file {
            if let Some(l) = line {
                cmd.arg("--goto").arg(format!("{}:{l}", target_file.display()));
            } else {
                cmd.arg(target_file);
            }
        }
        cmd.spawn()
            .map_err(|e| AppError::Handoff(format!("avvio IDE '{bin}' fallito: {e}")))?;
        Ok(())
    }
}

pub struct WindowsScreenshot;

impl ScreenshotBackend for WindowsScreenshot {
    fn capture_region_png_base64(&self) -> AppResult<String> {
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -Name DpiUtil -Namespace Roomie -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][Roomie.DpiUtil]::SetProcessDPIAware()
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
$full = New-Object System.Drawing.Bitmap($vs.Width, $vs.Height)
$fg = [System.Drawing.Graphics]::FromImage($full)
$fg.CopyFromScreen($vs.Location, [System.Drawing.Point]::Empty, $vs.Size)
$fg.Dispose()

$dim = New-Object System.Drawing.Bitmap($vs.Width, $vs.Height)
$dg = [System.Drawing.Graphics]::FromImage($dim)
$dg.DrawImage($full, 0, 0)
$veil = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(120, 0, 0, 0))
$dg.FillRectangle($veil, 0, 0, $vs.Width, $vs.Height)
$veil.Dispose()
$dg.Dispose()

$form = New-Object System.Windows.Forms.Form
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.Bounds = $vs
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.Cursor = [System.Windows.Forms.Cursors]::Cross
$form.KeyPreview = $true
$prop = $form.GetType().GetProperty('DoubleBuffered', [System.Reflection.BindingFlags]'Instance,NonPublic')
if ($prop) { $prop.SetValue($form, $true, $null) }

$state = @{ dragging = $false; start = [System.Drawing.Point]::Empty; rect = [System.Drawing.Rectangle]::Empty; cancelled = $false }
$pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 99, 179, 237), 2)

$form.Add_Paint({
    param($s, $e)
    $e.Graphics.DrawImageUnscaled($dim, 0, 0)
    if ($state.rect.Width -gt 0 -and $state.rect.Height -gt 0) {
        $e.Graphics.DrawImage($full, $state.rect, $state.rect, [System.Drawing.GraphicsUnit]::Pixel)
        $e.Graphics.DrawRectangle($pen, $state.rect)
    }
})
$form.Add_MouseDown({
    param($s, $e)
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Right) {
        $state.cancelled = $true
        $form.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
        $form.Close()
        return
    }
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
        $state.dragging = $true
        $state.start = $e.Location
        $state.rect = [System.Drawing.Rectangle]::new($e.X, $e.Y, 0, 0)
    }
})
$form.Add_MouseMove({
    param($s, $e)
    if (-not $state.dragging) { return }
    $x = [Math]::Min($state.start.X, $e.X)
    $y = [Math]::Min($state.start.Y, $e.Y)
    $w = [Math]::Abs($e.X - $state.start.X)
    $h = [Math]::Abs($e.Y - $state.start.Y)
    $state.rect = [System.Drawing.Rectangle]::new($x, $y, $w, $h)
    $form.Invalidate()
})
$form.Add_MouseUp({
    param($s, $e)
    if (-not $state.dragging) { return }
    $state.dragging = $false
    if ($state.rect.Width -ge 4 -and $state.rect.Height -ge 4) {
        $form.DialogResult = [System.Windows.Forms.DialogResult]::OK
    } else {
        $state.cancelled = $true
        $form.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
    }
    $form.Close()
})
$form.Add_KeyDown({
    param($s, $e)
    if ($e.KeyCode -eq [System.Windows.Forms.Keys]::Escape) {
        $state.cancelled = $true
        $form.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
        $form.Close()
    }
})

$res = $form.ShowDialog()
$pen.Dispose()
$form.Dispose()
$dim.Dispose()

if ($res -ne [System.Windows.Forms.DialogResult]::OK -or $state.cancelled -or $state.rect.Width -lt 4 -or $state.rect.Height -lt 4) {
    $full.Dispose()
    [Console]::Out.Write('CANCELLED')
    exit 2
}

$crop = New-Object System.Drawing.Bitmap($state.rect.Width, $state.rect.Height)
$cg = [System.Drawing.Graphics]::FromImage($crop)
$cg.DrawImage($full, [System.Drawing.Rectangle]::new(0, 0, $state.rect.Width, $state.rect.Height), $state.rect, [System.Drawing.GraphicsUnit]::Pixel)
$cg.Dispose()
$full.Dispose()
$ms = New-Object System.IO.MemoryStream
$crop.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$crop.Dispose()
[Convert]::ToBase64String($ms.ToArray())
$ms.Dispose()
"#;
        let out = Command::new("powershell")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", script])
            .output()
            .map_err(|e| AppError::Platform(format!("cattura regione Windows fallita: {e}")))?;
        let encoded = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if out.status.code() == Some(2) || encoded == "CANCELLED" {
            return Err(AppError::Platform("cattura regione annullata".into()));
        }
        if !out.status.success() {
            return Err(AppError::Platform(
                "PowerShell region screenshot ha restituito errore".into(),
            ));
        }
        if encoded.is_empty() {
            return Err(AppError::Platform(
                "cattura regione Windows ha restituito un payload vuoto".into(),
            ));
        }
        Ok(encoded)
    }

    fn capture_screen_png_base64(&self) -> AppResult<String> {
        // Cattura in memoria il monitor sotto il cursore (fallback schermo primario) con HiDPI aware.
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -Name DpiUtil -Namespace Roomie -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][Roomie.DpiUtil]::SetProcessDPIAware()
$screen = [System.Windows.Forms.Screen]::FromPoint([System.Windows.Forms.Cursor]::Position)
if ($null -eq $screen) { $screen = [System.Windows.Forms.Screen]::PrimaryScreen }
$bounds = $screen.Bounds
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
[Convert]::ToBase64String($ms.ToArray())
$ms.Dispose()
"#;
        let out = Command::new("powershell")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .output()
            .map_err(|e| AppError::Platform(format!("cattura schermo Windows fallita: {e}")))?;
        if !out.status.success() {
            return Err(AppError::Platform(
                "PowerShell screenshot ha restituito errore".into(),
            ));
        }
        let encoded = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if encoded.is_empty() {
            return Err(AppError::Platform(
                "cattura schermo Windows ha restituito un payload vuoto".into(),
            ));
        }
        Ok(encoded)
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(core::iter::once(0)).collect()
}

struct RegKeyGuard(HKEY);

impl Drop for RegKeyGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: handle aperto con successo da `RegOpenKeyExW` / `RegCreateKeyExW`.
            unsafe {
                RegCloseKey(self.0);
            }
        }
    }
}

const AUTOSTART_RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const AUTOSTART_VALUE_NAME: &str = "roomie";

/// Avvio automatico al login su Windows tramite `HKCU\...\Run`.
pub struct WindowsAutostart;

impl AutostartBackend for WindowsAutostart {
    fn is_enabled(&self) -> AppResult<bool> {
        let subkey = to_wide_null(AUTOSTART_RUN_SUBKEY);
        let value_name = to_wide_null(AUTOSTART_VALUE_NAME);
        let mut hkey: HKEY = core::ptr::null_mut();
        // SAFETY: lettura sola chiavi registro utente corrente.
        unsafe {
            let status = RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                KEY_QUERY_VALUE,
                &mut hkey,
            );
            if status != 0 {
                return Ok(false);
            }
            let _guard = RegKeyGuard(hkey);
            let mut data_len: u32 = 0;
            let q = RegQueryValueExW(
                hkey,
                value_name.as_ptr(),
                core::ptr::null(),
                core::ptr::null_mut(),
                core::ptr::null_mut(),
                &mut data_len,
            );
            Ok(q == 0 && data_len > 0)
        }
    }

    fn set_enabled(&self, enabled: bool) -> AppResult<()> {
        let subkey = to_wide_null(AUTOSTART_RUN_SUBKEY);
        let value_name = to_wide_null(AUTOSTART_VALUE_NAME);
        let mut hkey: HKEY = core::ptr::null_mut();

        // SAFETY: modifica del solo valore `roomie` in `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`.
        unsafe {
            if !enabled {
                let status = RegOpenKeyExW(
                    HKEY_CURRENT_USER,
                    subkey.as_ptr(),
                    0,
                    KEY_SET_VALUE,
                    &mut hkey,
                );
                if status != 0 {
                    return Ok(());
                }
                let _guard = RegKeyGuard(hkey);
                let _ = RegDeleteValueW(hkey, value_name.as_ptr());
                return Ok(());
            }

            let exe = std::env::current_exe().map_err(|e| {
                AppError::Platform(format!("impossibile determinare l'eseguibile Windows: {e}"))
            })?;
            let command_value = format!("\"{}\" --autostart", exe.display());
            let wide_val = to_wide_null(&command_value);
            let byte_len = (wide_val.len() * size_of::<u16>()) as u32;

            let status = RegCreateKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                core::ptr::null(),
                0,
                KEY_SET_VALUE,
                core::ptr::null(),
                &mut hkey,
                core::ptr::null_mut(),
            );
            if status != 0 {
                return Err(AppError::Platform(format!(
                    "RegCreateKeyExW autostart fallito (codice {status})"
                )));
            }
            let _guard = RegKeyGuard(hkey);
            let set_status = RegSetValueExW(
                hkey,
                value_name.as_ptr(),
                0,
                REG_SZ,
                wide_val.as_ptr().cast(),
                byte_len,
            );
            if set_status != 0 {
                return Err(AppError::Platform(format!(
                    "RegSetValueExW autostart fallito (codice {set_status})"
                )));
            }
            Ok(())
        }
    }
}

struct Win32HotkeyState {
    thread_id: u32,
    join: Option<std::thread::JoinHandle<()>>,
}

/// Scorciatoia globale su Windows via `RegisterHotKey` + thread message loop dedicato.
#[derive(Default)]
pub struct WindowsGlobalHotkey {
    active: Mutex<Option<Win32HotkeyState>>,
}

impl GlobalHotkeyBackend for WindowsGlobalHotkey {
    fn register_hotkey(
        &self,
        spec: &str,
        on_trigger: Arc<dyn Fn() + Send + Sync>,
    ) -> AppResult<String> {
        let parsed = parse_hotkey_spec(spec)?;
        let vk = win32_virtual_key(&parsed.key).ok_or_else(|| {
            AppError::Validation(format!(
                "Tasto non supportato su Windows: '{}'",
                parsed.key
            ))
        })?;
        self.unregister();

        let mut mods: u32 = MOD_NOREPEAT;
        if parsed.ctrl {
            mods |= MOD_CONTROL;
        }
        if parsed.alt {
            mods |= MOD_ALT;
        }
        if parsed.shift {
            mods |= MOD_SHIFT;
        }
        if parsed.super_key {
            mods |= MOD_WIN;
        }

        let (ready_tx, ready_rx) = std::sync::mpsc::sync_channel::<AppResult<u32>>(1);
        let join = std::thread::Builder::new()
            .name("roomie-win32-hotkey".into())
            .spawn(move || unsafe {
                let tid = GetCurrentThreadId();
                const HOTKEY_ID: i32 = 1;
                if RegisterHotKey(core::ptr::null_mut(), HOTKEY_ID, mods, vk) == 0 {
                    let _ = ready_tx.send(Err(AppError::Platform(
                        "RegisterHotKey fallito (scorciatoia già occupata?)".into(),
                    )));
                    return;
                }
                let _ = ready_tx.send(Ok(tid));
                let mut msg: MSG = core::mem::zeroed();
                while GetMessageW(&mut msg, core::ptr::null_mut(), 0, 0) > 0 {
                    if msg.message == WM_HOTKEY && msg.wParam == (HOTKEY_ID as usize) {
                        on_trigger();
                    }
                }
                UnregisterHotKey(core::ptr::null_mut(), HOTKEY_ID);
            })
            .map_err(|e| {
                AppError::Platform(format!("impossibile avviare thread hotkey Windows: {e}"))
            })?;

        match ready_rx.recv_timeout(Duration::from_secs(2)) {
            Ok(Ok(thread_id)) => {
                if let Ok(mut guard) = self.active.lock() {
                    *guard = Some(Win32HotkeyState {
                        thread_id,
                        join: Some(join),
                    });
                }
                Ok(spec.trim().to_string())
            }
            Ok(Err(err)) => {
                let _ = join.join();
                Err(err)
            }
            Err(_) => {
                drop(join);
                Err(AppError::Platform(
                    "timeout registrazione hotkey Windows".into(),
                ))
            }
        }
    }

    fn unregister(&self) {
        let state = self.active.lock().ok().and_then(|mut g| g.take());
        if let Some(mut st) = state {
            // SAFETY: invia `WM_QUIT` al thread loop hotkey registrato in precedenza.
            unsafe {
                PostThreadMessageW(st.thread_id, WM_QUIT, 0, 0);
            }
            if let Some(join) = st.join.take() {
                let _ = join.join();
            }
        }
    }
}

impl Drop for WindowsGlobalHotkey {
    fn drop(&mut self) {
        self.unregister();
    }
}

struct TempAudioFile(PathBuf);

impl Drop for TempAudioFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn mci_exec(cmd: &str) -> AppResult<()> {
    let wide = to_wide_null(cmd);
    // SAFETY: chiamata sincrona WinMM `mciSendStringW` con buffer null-terminated.
    let rc = unsafe { mciSendStringW(wide.as_ptr(), core::ptr::null_mut(), 0, core::ptr::null_mut()) };
    if rc != 0 {
        return Err(AppError::Stt(format!("mciSendStringW fallito (codice {rc})")));
    }
    Ok(())
}

enum MciCommand {
    Start(PathBuf, std::sync::mpsc::SyncSender<AppResult<()>>),
    Stop(std::sync::mpsc::SyncSender<AppResult<Vec<u8>>>),
    Cancel(std::sync::mpsc::SyncSender<()>),
}

/// Registrazione audio PCM 16 kHz mono WAV su Windows via `mciSendStringW` (`winmm.dll`).
/// Tutte le chiamate MCI avvengono su un worker thread dedicato per rispettare la thread affinity.
#[derive(Default)]
pub struct WindowsAudioRecorder {
    worker: Mutex<Option<std::sync::mpsc::Sender<MciCommand>>>,
}

impl WindowsAudioRecorder {
    fn ensure_worker(&self) -> AppResult<std::sync::mpsc::Sender<MciCommand>> {
        let mut guard = self
            .worker
            .lock()
            .map_err(|_| AppError::Stt("mutex registratore audio corrotto".into()))?;
        if let Some(tx) = guard.as_ref() {
            return Ok(tx.clone());
        }
        let (tx, rx) = std::sync::mpsc::channel::<MciCommand>();
        std::thread::Builder::new()
            .name("roomie-win32-mci".into())
            .spawn(move || {
                let mut active_wav: Option<PathBuf> = None;
                while let Ok(cmd) = rx.recv() {
                    match cmd {
                        MciCommand::Start(wav_path, reply) => {
                            if active_wav.is_some() {
                                let _ = reply.send(Err(AppError::Stt(
                                    "registrazione già in corso".into(),
                                )));
                                continue;
                            }
                            let _ = mci_exec("close roomie_ptt");
                            let res = mci_exec("open new type waveaudio alias roomie_ptt")
                                .and_then(|()| {
                                    mci_exec(
                                        "set roomie_ptt bitspersample 16 samplespersec 16000 channels 1",
                                    )
                                })
                                .and_then(|()| mci_exec("record roomie_ptt"));
                            if res.is_ok() {
                                active_wav = Some(wav_path);
                            } else {
                                let _ = mci_exec("close roomie_ptt");
                            }
                            let _ = reply.send(res);
                        }
                        MciCommand::Stop(reply) => {
                            let Some(wav_path) = active_wav.take() else {
                                let _ = reply.send(Err(AppError::Stt(
                                    "nessuna registrazione attiva".into(),
                                )));
                                continue;
                            };
                            let _cleanup = TempAudioFile(wav_path.clone());
                            let _ = mci_exec("stop roomie_ptt");
                            let save_cmd = format!("save roomie_ptt \"{}\"", wav_path.display());
                            let save_res = mci_exec(&save_cmd);
                            let _ = mci_exec("close roomie_ptt");
                            let result = save_res.and_then(|()| {
                                let bytes = std::fs::read(&wav_path).map_err(|e| {
                                    AppError::Stt(format!("lettura WAV Windows fallita: {e}"))
                                })?;
                                if bytes.is_empty() {
                                    return Err(AppError::Stt(
                                        "registrazione audio vuota".into(),
                                    ));
                                }
                                Ok(bytes)
                            });
                            let _ = reply.send(result);
                        }
                        MciCommand::Cancel(reply) => {
                            let _ = mci_exec("stop roomie_ptt");
                            let _ = mci_exec("close roomie_ptt");
                            if let Some(p) = active_wav.take() {
                                let _ = std::fs::remove_file(p);
                            }
                            let _ = reply.send(());
                        }
                    }
                }
                let _ = mci_exec("stop roomie_ptt");
                let _ = mci_exec("close roomie_ptt");
                if let Some(p) = active_wav.take() {
                    let _ = std::fs::remove_file(p);
                }
            })
            .map_err(|e| AppError::Stt(format!("impossibile avviare thread MCI audio: {e}")))?;
        *guard = Some(tx.clone());
        Ok(tx)
    }
}

impl AudioRecorderBackend for WindowsAudioRecorder {
    fn start_recording(&self) -> AppResult<()> {
        let tx = self.ensure_worker()?;
        let wav_path =
            std::env::temp_dir().join(format!("roomie-ptt-{}.wav", uuid::Uuid::new_v4()));
        let (reply_tx, reply_rx) = std::sync::mpsc::sync_channel(1);
        tx.send(MciCommand::Start(wav_path, reply_tx))
            .map_err(|_| AppError::Stt("thread audio Windows non disponibile".into()))?;
        reply_rx
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| AppError::Stt("timeout avvio registrazione audio Windows".into()))?
    }

    fn stop_recording(&self) -> AppResult<Vec<u8>> {
        let tx = self
            .worker
            .lock()
            .map_err(|_| AppError::Stt("mutex registratore audio corrotto".into()))?
            .clone()
            .ok_or_else(|| AppError::Stt("nessuna registrazione attiva".into()))?;
        let (reply_tx, reply_rx) = std::sync::mpsc::sync_channel(1);
        tx.send(MciCommand::Stop(reply_tx))
            .map_err(|_| AppError::Stt("thread audio Windows non disponibile".into()))?;
        reply_rx
            .recv_timeout(Duration::from_secs(10))
            .map_err(|_| AppError::Stt("timeout arresto registrazione audio Windows".into()))?
    }

    fn cancel_recording(&self) {
        let maybe_tx = self.worker.lock().ok().and_then(|g| g.clone());
        if let Some(tx) = maybe_tx {
            let (reply_tx, reply_rx) = std::sync::mpsc::sync_channel(1);
            if tx.send(MciCommand::Cancel(reply_tx)).is_ok() {
                let _ = reply_rx.recv_timeout(Duration::from_secs(2));
            }
        }
    }
}

pub struct WindowsFolderPicker;

impl FolderPickerBackend for WindowsFolderPicker {
    fn pick_directory(
        &self,
        initial_dir: Option<&Path>,
        title: Option<&str>,
    ) -> AppResult<Option<PathBuf>> {
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.ShowNewFolderButton = $true
if ($env:ROOMIE_PICK_TITLE) { $dlg.Description = $env:ROOMIE_PICK_TITLE }
if ($env:ROOMIE_PICK_INITIAL_DIR -and (Test-Path -LiteralPath $env:ROOMIE_PICK_INITIAL_DIR)) {
  $dlg.SelectedPath = $env:ROOMIE_PICK_INITIAL_DIR
}
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Out.Write($dlg.SelectedPath)
}
"#;
        let mut cmd = Command::new("powershell");
        cmd.creation_flags(CREATE_NO_WINDOW)
            .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", script])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(dir) = initial_dir.filter(|p| p.is_dir()) {
            cmd.env("ROOMIE_PICK_INITIAL_DIR", dir.as_os_str());
        }
        if let Some(title) = title.filter(|s| !s.trim().is_empty()) {
            cmd.env("ROOMIE_PICK_TITLE", title.trim());
        }
        let out = cmd
            .output()
            .map_err(|e| AppError::Platform(format!("avvio selettore cartelle Windows fallito: {e}")))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(AppError::Platform(if stderr.is_empty() {
                "selettore cartelle Windows terminato con errore".into()
            } else {
                format!("selettore cartelle Windows fallito: {stderr}")
            }));
        }
        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() {
            Ok(None)
        } else {
            Ok(Some(PathBuf::from(raw)))
        }
    }
}

