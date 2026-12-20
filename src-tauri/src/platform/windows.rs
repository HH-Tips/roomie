use std::ffi::c_void;
use std::mem::size_of;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use windows_sys::Win32::Foundation::{GlobalFree, HGLOBAL, HWND, RECT};
use windows_sys::Win32::Graphics::Gdi::{
    CreateRectRgn, DeleteObject, GetMonitorInfoW, MonitorFromWindow, MONITORINFO,
    MONITOR_DEFAULTTONEAREST,
};
use windows_sys::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    SetClipboardData,
};
use windows_sys::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
};
use windows_sys::Win32::System::Ole::CF_UNICODETEXT;
use windows_sys::Win32::System::Threading::GetCurrentProcessId;
use windows_sys::Win32::UI::Shell::SHQueryUserNotificationState;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetDesktopWindow, GetForegroundWindow, GetShellWindow, GetWindowLongW, GetWindowRect,
    GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, SetWindowLongW, SetWindowPos,
    GWL_EXSTYLE, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};

use crate::error::{AppError, AppResult};
use crate::platform::{
    compute_collapsed_handle_rect, compute_top_drawer_size, is_quns_fullscreen_state,
    is_rect_covering_monitor, position_top_center_with_width, resize_and_center_top_edge,
    resolve_target_monitor, safe_scale_factor, ActiveWindowBackend, ClipboardBackend,
    KeyringBackend, NotificationBackend, OverlayBackend, PlatformOverlay, ScreenshotBackend,
    TerminalLauncher, KEYRING_SERVICE,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Applica gli stili estesi Win32 per l'overlay topmost (`WS_EX_TOOLWINDOW` e `WS_EX_NOACTIVATE` quando collassato).
fn apply_win32_overlay_styles(hwnd: HWND, is_open: bool) {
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
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

/// Aggiorna la regione interattiva Win32 (`SetWindowRgn`):
/// - `is_open = true`: reset (`null`) — l'intera finestra riceve eventi pointer.
/// - `is_open = false`: limita l'input alla sola striscia centrale superiore dell'handle collassato.
fn apply_win32_input_region(window: &tauri::WebviewWindow, is_open: bool) -> AppResult<()> {
    let hwnd = window
        .hwnd()
        .map_err(|e| AppError::Platform(e.to_string()))?
        .0 as HWND;
    if hwnd.is_null() {
        return Ok(());
    }

    apply_win32_overlay_styles(hwnd, is_open);

    // SAFETY: `SetWindowRgn` assume la proprietà di `hrgn` solo se restituisce != 0;
    // in caso contrario liberiamo esplicitamente l'oggetto GDI per evitare leak.
    unsafe {
        if is_open {
            windows_sys::Win32::Graphics::Gdi::SetWindowRgn(hwnd, core::ptr::null_mut(), 1);
        } else {
            let scale = window.scale_factor().ok().map(safe_scale_factor).unwrap_or(1.0);
            let win_phys_w = window
                .outer_size()
                .ok()
                .map(|s| s.width as i32)
                .unwrap_or_else(|| (f64::from(crate::platform::COLLAPSED_HANDLE_WIDTH_PX) * scale).round() as i32);
            let (x, y, w, h) = compute_collapsed_handle_rect(win_phys_w, scale);
            let hrgn = CreateRectRgn(x, y, x + w, y + h);
            if !hrgn.is_null() {
                if windows_sys::Win32::Graphics::Gdi::SetWindowRgn(hwnd, hrgn, 1) == 0 {
                    DeleteObject(hrgn);
                }
            }
        }
    }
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

/// Implementazione Windows 10/11 (topmost + tool window + click-through handle + rilevazione fullscreen).
/// Nota: da compilare e verificare su target Windows.
pub struct WindowsOverlay {
    drawer_open: AtomicBool,
}

impl Default for WindowsOverlay {
    fn default() -> Self {
        Self {
            drawer_open: AtomicBool::new(true),
        }
    }
}

impl PlatformOverlay for WindowsOverlay {
    fn backend(&self) -> OverlayBackend {
        OverlayBackend::WindowsTopmost
    }

    fn configure_top_edge_window(
        &self,
        window: &tauri::WebviewWindow,
        initial_height_px: u16,
    ) -> AppResult<()> {
        let sized = resize_and_center_top_edge(window, initial_height_px)?;
        window
            .set_always_on_top(true)
            .map_err(|e| AppError::Platform(e.to_string()))?;
        window
            .set_skip_taskbar(true)
            .map_err(|e| AppError::Platform(e.to_string()))?;
        let _ = window.set_visible_on_all_workspaces(true);
        window.show().map_err(|e| AppError::Platform(e.to_string()))?;
        let _ = position_top_center_with_width(window, sized.map(|(w, _)| w));
        let _ = apply_win32_input_region(window, self.drawer_open.load(Ordering::Relaxed));
        Ok(())
    }

    fn set_drawer_input_region(
        &self,
        window: &tauri::WebviewWindow,
        is_open: bool,
    ) -> AppResult<()> {
        self.drawer_open.store(is_open, Ordering::Relaxed);
        apply_win32_input_region(window, is_open)
    }

    fn sync_window_geometry(&self, window: &tauri::WebviewWindow, height_px: u16) -> AppResult<()> {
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
            let _ = apply_win32_input_region(window, self.drawer_open.load(Ordering::Relaxed));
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

impl NotificationBackend for WindowsNotifications {
    fn notify(&self, title: &str, body: &str, _session_id: Option<&str>) -> AppResult<()> {
        // Invoca WinRT Toast Notification in modo non bloccante passando titolo/corpo via env
        // ed eseguendo l'escape XML tramite SecurityElement per evitare injection.
        let script = r#"
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
$t = [System.Security.SecurityElement]::Escape($env:ROOMIE_NOTIFY_TITLE)
$b = [System.Security.SecurityElement]::Escape($env:ROOMIE_NOTIFY_BODY)
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>")
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('roomie').Show($toast)
"#;
        Command::new("powershell")
            .creation_flags(CREATE_NO_WINDOW)
            .env("ROOMIE_NOTIFY_TITLE", title)
            .env("ROOMIE_NOTIFY_BODY", body)
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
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
            return match entry.get_password() {
                Ok(secret) => Ok(Some(secret)),
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(e) => Err(AppError::Keyring(e.to_string())),
            };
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
            return entry
                .set_password(secret)
                .map_err(|e| AppError::Keyring(e.to_string()));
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
            return match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(e) => Err(AppError::Keyring(e.to_string())),
            };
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

pub struct WindowsLauncher;

impl TerminalLauncher for WindowsLauncher {
    fn open_terminal_with_command(
        &self,
        terminal_cmd: Option<&str>,
        cwd: &Path,
        command: &str,
    ) -> AppResult<()> {
        if let Some(custom) = terminal_cmd.filter(|s| !s.trim().is_empty()) {
            Command::new(custom)
                .current_dir(cwd)
                .args(["-NoExit", "-Command", command])
                .spawn()
                .map_err(|e| AppError::Handoff(format!("avvio terminale '{custom}' fallito: {e}")))?;
            return Ok(());
        }

        if Command::new("wt")
            .args([
                "-d",
                &cwd.to_string_lossy(),
                "powershell",
                "-NoExit",
                "-Command",
                command,
            ])
            .spawn()
            .is_ok()
        {
            return Ok(());
        }

        Command::new("powershell")
            .current_dir(cwd)
            .args(["-NoExit", "-Command", command])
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
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("code");
        let mut cmd = Command::new(bin);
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
        Err(AppError::Platform(
            "cattura regione non ancora implementata su target Windows".into(),
        ))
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
