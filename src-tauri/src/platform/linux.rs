use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, Once};

use gtk::glib::object::ObjectType;
use gtk::glib::prelude::{ObjectExt, ToVariant};
use gtk::prelude::{CssProviderExt, GtkWindowExt, WidgetExt};

use crate::error::{AppError, AppResult};
use crate::platform::{
    compute_collapsed_handle_rect, compute_top_drawer_size,
    format_xdg_shortcut_trigger, parse_hotkey_spec, position_top_center_with_width,
    resize_and_center_top_edge, resolve_target_monitor, safe_scale_factor, x11_keysym_name,
    ActiveWindowBackend, AudioRecorderBackend, AutostartBackend, ClipboardBackend,
    FolderPickerBackend, GlobalHotkeyBackend, KeyringBackend, NotificationBackend, OverlayBackend,
    ParsedHotkey, PlatformOverlay, ScreenshotBackend, TerminalLauncher, COLLAPSED_HANDLE_WIDTH_PX,
    DRAWER_CLOSE_ANIMATION_MS, KEYRING_SERVICE,
};

const KWIN_ANCHOR_SCRIPT_NAME: &str = "roomie_top_anchor";
const KWIN_FULLSCREEN_SCRIPT_NAME: &str = "roomie_fullscreen_probe";
const FULLSCREEN_DBUS_PATH: &str = "/app/roomie/FullscreenProbe";
const FULLSCREEN_DBUS_INTERFACE: &str = "app.roomie.FullscreenProbe";
const FULLSCREEN_DBUS_XML: &str = r#"<node><interface name="app.roomie.FullscreenProbe"><method name="SetFullscreen"><arg name="active" type="b" direction="in"/></method></interface></node>"#;
const KWIN_DBUS_TIMEOUT_MSEC: i32 = 2000;
const GTK_LAYER_SHELL_LAYER_BOTTOM: libc::c_int = 1;
const GTK_LAYER_SHELL_LAYER_TOP: libc::c_int = 2;
const GTK_LAYER_SHELL_EDGE_LEFT: libc::c_int = 0;
const GTK_LAYER_SHELL_EDGE_RIGHT: libc::c_int = 1;
const GTK_LAYER_SHELL_EDGE_TOP: libc::c_int = 2;
const GTK_LAYER_SHELL_EDGE_BOTTOM: libc::c_int = 3;
const GTK_LAYER_SHELL_KEYBOARD_MODE_NONE: libc::c_int = 0;
const GTK_LAYER_SHELL_KEYBOARD_MODE_ON_DEMAND: libc::c_int = 2;

/// Nome della proprietà/marker nel titolo usato per comunicare lo stato collassato allo script KWin.
const COLLAPSED_WINDOW_TITLE: &str = "roomie [collapsed]";
/// Marker temporaneo nel titolo per sospendere `keepAbove` mentre è aperto un dialog nativo OS.
const YIELD_WINDOW_TITLE: &str = "roomie [yield]";
/// Marker combinato per drawer collassato e temporaneamente abbassato (es. fullscreen attivo).
const COLLAPSED_YIELD_WINDOW_TITLE: &str = "roomie [collapsed][yield]";

const KWIN_ANCHOR_SCRIPT_JS: &str = r#"(function () {
  var MATCH_NAMES = ["roomie", "app.roomie.desktop"];
  var COLLAPSED_MARKER = "[collapsed]";
  var YIELD_MARKER = "[yield]";
  var roomieWin = null;
  var lastOutputName = null;
  var lastActiveOtherWin = null;

  function isRoomie(w) {
    if (!w) return false;
    var cap = String(w.caption || "").toLowerCase();
    var rn = String(w.resourceName || "").toLowerCase();
    var rc = String(w.resourceClass || "").toLowerCase();
    for (var i = 0; i < MATCH_NAMES.length; i++) {
      var name = MATCH_NAMES[i];
      if (rn === name || rc === name) {
        return true;
      }
    }
    return (
      cap === "roomie" ||
      cap === "roomie [collapsed]" ||
      cap === "roomie [yield]" ||
      cap === "roomie [collapsed][yield]"
    );
  }

  function isCollapsed(w) {
    if (!w) return false;
    return String(w.caption || "").toLowerCase().indexOf(COLLAPSED_MARKER) !== -1;
  }

  function isYielding(w) {
    if (!w) return false;
    return String(w.caption || "").toLowerCase().indexOf(YIELD_MARKER) !== -1;
  }

  function applyWindowFlags(w) {
    try {
      w.keepAbove = !isYielding(w);
      w.skipTaskbar = true;
      w.skipPager = true;
      w.skipSwitcher = true;
      w.onAllDesktops = true;
    } catch (e) {}
    try {
      if (Array.isArray(w.activities) && w.activities.length > 0) {
        w.activities = [];
      }
    } catch (e) {}
  }

  function resolveTargetOutput(w, preferCursor) {
    if (preferCursor) {
      try {
        if (workspace.screenAt && workspace.cursorPos) {
          var underCursor = workspace.screenAt(workspace.cursorPos);
          if (underCursor && underCursor.geometry) return underCursor;
        }
      } catch (e) {}
    }
    try {
      if (workspace.activeScreen && workspace.activeScreen.geometry) {
        return workspace.activeScreen;
      }
    } catch (e) {}
    return w && w.output ? w.output : null;
  }

  function getOutputKey(out) {
    if (!out) return null;
    if (out.name) return String(out.name);
    if (out.geometry) {
      return (
        out.geometry.x +
        "," +
        out.geometry.y +
        "," +
        out.geometry.width +
        "x" +
        out.geometry.height
      );
    }
    return null;
  }

  function snapTopCenter(w, targetOut) {
    if (!isRoomie(w)) return;
    applyWindowFlags(w);
    var out = targetOut || w.output || resolveTargetOutput(w, false);
    var outGeo = out && out.geometry ? out.geometry : workspace.virtualScreenGeometry;
    if (!outGeo || !w.frameGeometry) return;
    var g = Object.assign({}, w.frameGeometry);
    var targetX = Math.round(outGeo.x + Math.max(0, (outGeo.width - g.width) / 2));
    var targetY = Math.round(outGeo.y);
    if (Math.abs(g.x - targetX) > 1 || Math.abs(g.y - targetY) > 1) {
      g.x = targetX;
      g.y = targetY;
      w.frameGeometry = g;
    }
    lastOutputName = getOutputKey(out);
  }

  function followOutputIfNeeded(w, preferCursor) {
    if (!isRoomie(w)) return;
    applyWindowFlags(w);
    var targetOut = resolveTargetOutput(w, preferCursor);
    if (!targetOut) {
      snapTopCenter(w, null);
      return;
    }
    var targetKey = getOutputKey(targetOut);
    if (targetKey && targetKey === lastOutputName) {
      return;
    }
    try {
      if (workspace.sendClientToScreen && w.output !== targetOut) {
        workspace.sendClientToScreen(w, targetOut);
      }
    } catch (e) {}
    snapTopCenter(w, targetOut);
  }

  function isWindowOnCurrentDesktop(w) {
    if (!w) return false;
    if (w.onAllDesktops) return true;
    try {
      var curDesktop = workspace.currentDesktop;
      if (curDesktop && Array.isArray(w.desktops)) {
        for (var i = 0; i < w.desktops.length; i++) {
          var d = w.desktops[i];
          if (d === curDesktop || (d && curDesktop.id && d.id === curDesktop.id)) {
            return true;
          }
        }
        return false;
      }
      if (typeof w.desktop === "number" && typeof workspace.currentDesktop === "number") {
        return w.desktop === workspace.currentDesktop || w.desktop === -1;
      }
    } catch (e) {}
    return false;
  }

  function isWindowOnCurrentActivity(w) {
    if (!w) return false;
    try {
      if (Array.isArray(w.activities) && w.activities.length > 0 && workspace.currentActivity) {
        return w.activities.indexOf(workspace.currentActivity) !== -1;
      }
    } catch (e) {}
    return true;
  }

  function canRestoreFocusTo(win, roomie) {
    if (!win || win.deleted || win === roomie || isRoomie(win)) {
      return false;
    }
    if (win.minimized) {
      return false;
    }
    return isWindowOnCurrentDesktop(win) && isWindowOnCurrentActivity(win);
  }

  function releaseFocusIfCollapsed(w) {
    if (!w || !isCollapsed(w)) return;
    try {
      if (workspace.activeWindow !== w) return;
      if (canRestoreFocusTo(lastActiveOtherWin, w)) {
        workspace.activeWindow = lastActiveOtherWin;
      } else {
        workspace.activeWindow = null;
      }
    } catch (e) {}
  }

  function hookWindow(w) {
    if (!w) return;
    if (isRoomie(w)) {
      roomieWin = w;
      snapTopCenter(w, resolveTargetOutput(w, true));
    }
    if (w.closed) {
      w.closed.connect(function () {
        if (roomieWin === w) {
          roomieWin = null;
          lastOutputName = null;
        }
        if (lastActiveOtherWin === w) {
          lastActiveOtherWin = null;
        }
      });
    }
    if (w.captionChanged) {
      w.captionChanged.connect(function () {
        if (!isRoomie(w)) return;
        roomieWin = w;
        var collapsed = isCollapsed(w);
        snapTopCenter(w, collapsed ? resolveTargetOutput(w, true) : w.output);
        if (collapsed) {
          releaseFocusIfCollapsed(w);
        }
      });
    }
    if (w.resourceClassChanged) {
      w.resourceClassChanged.connect(function () {
        if (!isRoomie(w)) return;
        roomieWin = w;
        snapTopCenter(w, w.output);
      });
    }
    if (w.resourceNameChanged) {
      w.resourceNameChanged.connect(function () {
        if (!isRoomie(w)) return;
        roomieWin = w;
        snapTopCenter(w, w.output);
      });
    }
    if (w.hiddenChanged) {
      w.hiddenChanged.connect(function () {
        if (!isRoomie(w) || w.hidden) return;
        roomieWin = w;
        snapTopCenter(w, isCollapsed(w) ? resolveTargetOutput(w, true) : w.output);
      });
    }
    if (w.frameGeometryChanged) {
      w.frameGeometryChanged.connect(function () {
        if (!isRoomie(w)) return;
        snapTopCenter(w, w.output);
      });
    }
    if (w.onAllDesktopsChanged) {
      w.onAllDesktopsChanged.connect(function () {
        if (isRoomie(w) && !w.onAllDesktops) {
          applyWindowFlags(w);
        }
      });
    }
    if (w.outputChanged) {
      w.outputChanged.connect(function () {
        if (!isRoomie(w)) return;
        snapTopCenter(w, w.output);
      });
    }
  }

  if (workspace.windowAdded) {
    workspace.windowAdded.connect(hookWindow);
  }
  if (workspace.currentDesktopChanged) {
    workspace.currentDesktopChanged.connect(function () {
      if (!roomieWin) return;
      applyWindowFlags(roomieWin);
      if (isCollapsed(roomieWin)) {
        followOutputIfNeeded(roomieWin, true);
      } else {
        snapTopCenter(roomieWin, roomieWin.output);
      }
    });
  }
  if (workspace.screensChanged) {
    workspace.screensChanged.connect(function () {
      if (!roomieWin) return;
      lastOutputName = null;
      snapTopCenter(roomieWin, resolveTargetOutput(roomieWin, true));
    });
  }
  if (workspace.windowActivated) {
    workspace.windowActivated.connect(function (active) {
      if (active && !isRoomie(active)) {
        lastActiveOtherWin = active;
      }
      if (!roomieWin || !active || active === roomieWin || isRoomie(active)) return;
      if (isCollapsed(roomieWin)) {
        followOutputIfNeeded(roomieWin, false);
      } else {
        applyWindowFlags(roomieWin);
      }
    });
  }
  if (workspace.cursorPosChanged) {
    workspace.cursorPosChanged.connect(function () {
      if (!roomieWin || !isCollapsed(roomieWin)) return;
      followOutputIfNeeded(roomieWin, true);
    });
  }

  var list = workspace.windowList ? workspace.windowList() : [];
  for (var i = 0; i < list.length; i++) {
    hookWindow(list[i]);
  }
})();
"#;

const KWIN_FULLSCREEN_SCRIPT_TEMPLATE: &str = r#"(function () {
  var DBUS_DEST = "__ROOMIE_DBUS_DEST__";
  var DBUS_PATH = "/app/roomie/FullscreenProbe";
  var DBUS_IFACE = "app.roomie.FullscreenProbe";
  var MATCH_NAMES = ["roomie", "app.roomie.desktop"];
  var lastReported = null;

  function isRoomie(w) {
    if (!w) return false;
    var cap = String(w.caption || "").toLowerCase();
    var rn = String(w.resourceName || "").toLowerCase();
    var rc = String(w.resourceClass || "").toLowerCase();
    for (var i = 0; i < MATCH_NAMES.length; i++) {
      var name = MATCH_NAMES[i];
      if (rn === name || rc === name) {
        return true;
      }
    }
    return (
      cap === "roomie" ||
      cap === "roomie [collapsed]" ||
      cap === "roomie [yield]" ||
      cap === "roomie [collapsed][yield]"
    );
  }

  function isWindowOnCurrentDesktop(w) {
    if (!w) return false;
    if (w.onAllDesktops) return true;
    try {
      var curDesktop = workspace.currentDesktop;
      if (curDesktop && Array.isArray(w.desktops)) {
        for (var i = 0; i < w.desktops.length; i++) {
          var d = w.desktops[i];
          if (d === curDesktop || (d && curDesktop.id && d.id === curDesktop.id)) {
            return true;
          }
        }
        return false;
      }
      if (typeof w.desktop === "number" && typeof workspace.currentDesktop === "number") {
        return w.desktop === workspace.currentDesktop || w.desktop === -1;
      }
    } catch (e) {}
    return false;
  }

  function isWindowOnCurrentActivity(w) {
    if (!w) return false;
    try {
      if (Array.isArray(w.activities) && w.activities.length > 0 && workspace.currentActivity) {
        return w.activities.indexOf(workspace.currentActivity) !== -1;
      }
    } catch (e) {}
    return true;
  }

  function getOutputKey(out) {
    if (!out) return null;
    if (out.name) return String(out.name);
    if (out.geometry) {
      return (
        out.geometry.x +
        "," +
        out.geometry.y +
        "," +
        out.geometry.width +
        "x" +
        out.geometry.height
      );
    }
    return null;
  }

  function resolveTargetOutput() {
    try {
      if (workspace.screenAt && workspace.cursorPos) {
        var underCursor = workspace.screenAt(workspace.cursorPos);
        if (underCursor && underCursor.geometry) return underCursor;
      }
    } catch (e) {}
    try {
      if (workspace.activeScreen && workspace.activeScreen.geometry) {
        return workspace.activeScreen;
      }
    } catch (e) {}
    return null;
  }

  function hasFullscreenWindow() {
    try {
      var active = workspace.activeWindow;
      if (active && !active.deleted && !active.minimized && !isRoomie(active) && Boolean(active.fullScreen)) {
        return true;
      }
    } catch (e) {}

    var targetOut = resolveTargetOutput();
    var targetKey = getOutputKey(targetOut);
    var list = [];
    try {
      list = workspace.windowList ? workspace.windowList() : [];
    } catch (e) {}
    for (var i = 0; i < list.length; i++) {
      var w = list[i];
      if (!w || w.deleted || w.minimized || isRoomie(w)) continue;
      if (!Boolean(w.fullScreen)) continue;
      if (!isWindowOnCurrentDesktop(w) || !isWindowOnCurrentActivity(w)) continue;
      var wKey = getOutputKey(w.output);
      if (!targetKey || !wKey || wKey === targetKey) {
        return true;
      }
    }
    return false;
  }

  function reportFullscreen() {
    var next = hasFullscreenWindow();
    if (next === lastReported) return;
    lastReported = next;
    try {
      callDBus(DBUS_DEST, DBUS_PATH, DBUS_IFACE, "SetFullscreen", next);
    } catch (e) {}
  }

  function hookWindow(w) {
    if (!w) return;
    var signals = [
      w.fullScreenChanged,
      w.minimizedChanged,
      w.closed,
      w.outputChanged,
      w.desktopsChanged,
      w.onAllDesktopsChanged,
      w.activitiesChanged
    ];
    for (var i = 0; i < signals.length; i++) {
      if (signals[i]) {
        signals[i].connect(reportFullscreen);
      }
    }
  }

  if (workspace.windowAdded) {
    workspace.windowAdded.connect(function (w) {
      hookWindow(w);
      reportFullscreen();
    });
  }
  if (workspace.windowActivated) {
    workspace.windowActivated.connect(reportFullscreen);
  }
  if (workspace.currentDesktopChanged) {
    workspace.currentDesktopChanged.connect(reportFullscreen);
  }
  if (workspace.currentActivityChanged) {
    workspace.currentActivityChanged.connect(reportFullscreen);
  }
  if (workspace.cursorPosChanged) {
    workspace.cursorPosChanged.connect(reportFullscreen);
  }
  if (workspace.screensChanged) {
    workspace.screensChanged.connect(reportFullscreen);
  }

  var initialList = workspace.windowList ? workspace.windowList() : [];
  for (var j = 0; j < initialList.length; j++) {
    hookWindow(initialList[j]);
  }
  reportFullscreen();
})();
"#;

fn render_kwin_fullscreen_script(unique_bus_name: &str) -> Option<String> {
    if unique_bus_name.is_empty()
        || !unique_bus_name.starts_with(':')
        || !unique_bus_name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'.' | b'_' | b'-'))
    {
        return None;
    }
    Some(KWIN_FULLSCREEN_SCRIPT_TEMPLATE.replace("__ROOMIE_DBUS_DEST__", unique_bus_name))
}

fn run_on_gtk_main<F>(window: &tauri::WebviewWindow, f: F) -> AppResult<()>
where
    F: FnOnce() + Send + 'static,
{
    if gtk::glib::MainContext::default().is_owner() {
        f();
        Ok(())
    } else {
        window
            .run_on_main_thread(f)
            .map_err(|e| AppError::Platform(e.to_string()))
    }
}

fn run_on_gtk_main_sync<F>(window: &tauri::WebviewWindow, f: F) -> AppResult<()>
where
    F: FnOnce() -> AppResult<()> + Send + 'static,
{
    if gtk::glib::MainContext::default().is_owner() {
        return f();
    }
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(f());
        })
        .map_err(|e| AppError::Platform(e.to_string()))?;
    rx.recv_timeout(std::time::Duration::from_secs(3))
        .map_err(|e| AppError::Platform(format!("timeout operazione GTK main thread: {e}")))?
}

fn private_runtime_dir() -> PathBuf {
    use std::os::unix::fs::DirBuilderExt;
    if let Some(xdg) = std::env::var_os("XDG_RUNTIME_DIR") {
        let p = PathBuf::from(xdg);
        if crate::platform::is_safe_private_dir(&p) {
            return p;
        }
    }
    let uid = unsafe { libc::geteuid() };
    let fallback = std::env::temp_dir().join(format!("roomie-runtime-{uid}"));
    if fallback.exists() || fallback.symlink_metadata().is_ok() {
        if crate::platform::is_safe_private_dir(&fallback) {
            return fallback;
        }
        let unique = std::env::temp_dir().join(format!(
            "roomie-runtime-{uid}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let _ = std::fs::DirBuilder::new()
            .recursive(false)
            .mode(0o700)
            .create(&unique);
        return unique;
    }
    if std::fs::DirBuilder::new()
        .recursive(false)
        .mode(0o700)
        .create(&fallback)
        .is_ok()
        && crate::platform::is_safe_private_dir(&fallback)
    {
        return fallback;
    }
    let unique = std::env::temp_dir().join(format!(
        "roomie-runtime-{uid}-{}",
        uuid::Uuid::new_v4().simple()
    ));
    let _ = std::fs::DirBuilder::new()
        .recursive(false)
        .mode(0o700)
        .create(&unique);
    unique
}

fn is_kde_session() -> bool {
    let desktop = std::env::var("XDG_CURRENT_DESKTOP")
        .unwrap_or_default()
        .to_ascii_lowercase();
    desktop.contains("kde") || desktop.contains("plasma") || std::env::var_os("KDE_FULL_SESSION").is_some()
}

fn apply_gtk_size_request(window: &tauri::WebviewWindow, width: f64, height: f64) {
    if let Ok(gtk_win) = window.gtk_window() {
        let w = width.round() as i32;
        let h = height.round() as i32;
        gtk_win.set_size_request(w, h);
        gtk_win.set_default_size(w, h);
    }
}

fn should_lower_overlay(is_open: bool, fullscreen_suppressed: bool, dialog_lowered: bool) -> bool {
    dialog_lowered || (!is_open && fullscreen_suppressed)
}

fn kwin_window_title(is_open: bool, lowered: bool) -> &'static str {
    match (is_open, lowered) {
        (true, false) => "roomie",
        (true, true) => YIELD_WINDOW_TITLE,
        (false, false) => COLLAPSED_WINDOW_TITLE,
        (false, true) => COLLAPSED_YIELD_WINDOW_TITLE,
    }
}

/// Applica la maschera di input alla finestra GTK/GDK:
/// - `is_open = true`: reset (`None`) — l'intera finestra riceve eventi pointer.
/// - `is_open = false` e `fullscreen_suppressed = true`: regione vuota — nessun pixel intercetta input.
/// - `is_open = false` e `fullscreen_suppressed = false`: limita l'input alla sola striscia dell'handle
///   in alto al centro, lasciando passare tutti i click sul resto dell'area trasparente.
fn apply_gtk_input_region(
    window: &tauri::WebviewWindow,
    is_open: bool,
    fullscreen_suppressed: bool,
) {
    let Ok(gtk_win) = window.gtk_window() else {
        return;
    };

    if is_open {
        gtk_win.input_shape_combine_region(None);
    } else if fullscreen_suppressed {
        let empty = gtk::cairo::Region::create();
        gtk_win.input_shape_combine_region(Some(&empty));
    } else {
        let win_logical_w = window
            .outer_size()
            .ok()
            .zip(window.scale_factor().ok())
            .map(|(size, scale)| (size.width as f64 / safe_scale_factor(scale)).round() as i32)
            .unwrap_or_else(|| gtk_win.allocated_width())
            .max(COLLAPSED_HANDLE_WIDTH_PX);
        let (x, y, w, h) = compute_collapsed_handle_rect(win_logical_w, 1.0);
        let rect = gtk::cairo::RectangleInt::new(x, y, w, h);
        let region = gtk::cairo::Region::create_rectangle(&rect);
        gtk_win.input_shape_combine_region(Some(&region));
    }

    // Forza un commit della superficie su Wayland solo quando riduciamo la maschera di input
    // con la webview in idle; in apertura evita un repaint GTK extra sul frame 0 dello scorrimento.
    if !is_open {
        gtk_win.queue_draw();
    }
}

fn apply_linux_overlay_interaction(
    win: &tauri::WebviewWindow,
    is_open: bool,
    fullscreen_suppressed: bool,
    dialog_lowered: bool,
    layer_shell: bool,
    set_kb_addr: usize,
    set_layer_addr: usize,
) {
    let should_lower = should_lower_overlay(is_open, fullscreen_suppressed, dialog_lowered);
    if layer_shell {
        if let Ok(gtk_win) = win.gtk_window() {
            if set_kb_addr != 0 {
                let mode = if is_open {
                    GTK_LAYER_SHELL_KEYBOARD_MODE_ON_DEMAND
                } else {
                    GTK_LAYER_SHELL_KEYBOARD_MODE_NONE
                };
                // SAFETY: Puntatore funzione risolto da libgtk-layer-shell.so.0 (mai chiusa con dlclose).
                let set_keyboard_mode: FnSetKeyboardMode =
                    unsafe { std::mem::transmute(set_kb_addr) };
                unsafe {
                    set_keyboard_mode(gtk_win.as_ptr().cast::<c_void>(), mode);
                }
            }
            if set_layer_addr != 0 {
                let layer = if should_lower {
                    GTK_LAYER_SHELL_LAYER_BOTTOM
                } else {
                    GTK_LAYER_SHELL_LAYER_TOP
                };
                // SAFETY: Puntatore funzione risolto da libgtk-layer-shell.so.0 (mai chiusa con dlclose).
                let set_layer: FnSetLayer = unsafe { std::mem::transmute(set_layer_addr) };
                unsafe {
                    set_layer(gtk_win.as_ptr().cast::<c_void>(), layer);
                }
            }
        }
    } else {
        let _ = win.set_title(kwin_window_title(is_open, should_lower));
        let _ = win.set_always_on_top(!should_lower);
    }
    if let Ok(gtk_win) = win.gtk_window() {
        gtk_win.set_accept_focus(is_open);
    }
    apply_gtk_input_region(win, is_open, fullscreen_suppressed);
}

unsafe fn load_sym<T: Copy>(handle: *mut c_void, name: &[u8]) -> Option<T> {
    let sym = libc::dlsym(handle, name.as_ptr().cast());
    if sym.is_null() {
        None
    } else {
        Some(std::mem::transmute_copy(&sym))
    }
}

type FnSetKeyboardMode = unsafe extern "C" fn(*mut c_void, libc::c_int);
type FnSetLayer = unsafe extern "C" fn(*mut c_void, libc::c_int);

fn is_gtk_layer_shell_supported() -> bool {
    if std::env::var_os("WAYLAND_DISPLAY").is_none() {
        return false;
    }
    type FnIsSupported = unsafe extern "C" fn() -> libc::c_int;
    // SAFETY: `dlopen` senza `dlclose` per coerenza con GTK; chiamata read-only a `gtk_layer_is_supported`.
    unsafe {
        let handle = libc::dlopen(
            c"libgtk-layer-shell.so.0".as_ptr(),
            libc::RTLD_LAZY | libc::RTLD_LOCAL,
        );
        if handle.is_null() {
            return false;
        }
        let Some(is_supported) = load_sym::<FnIsSupported>(handle, b"gtk_layer_is_supported\0")
        else {
            return false;
        };
        is_supported() != 0
    }
}

fn try_attach_gtk_layer_shell(
    window: &tauri::WebviewWindow,
) -> Option<(FnSetKeyboardMode, FnSetLayer)> {
    std::env::var_os("WAYLAND_DISPLAY")?;

    type FnIsSupported = unsafe extern "C" fn() -> libc::c_int;
    type FnInitForWindow = unsafe extern "C" fn(*mut c_void);
    type FnSetNamespace = unsafe extern "C" fn(*mut c_void, *const libc::c_char);
    type FnSetAnchor = unsafe extern "C" fn(*mut c_void, libc::c_int, libc::c_int);
    type FnSetMargin = unsafe extern "C" fn(*mut c_void, libc::c_int, libc::c_int);
    type FnSetExclusiveZone = unsafe extern "C" fn(*mut c_void, libc::c_int);

    let Ok(gtk_win) = window.gtk_window() else {
        return None;
    };

    // SAFETY: Carica dinamicamente libgtk-layer-shell.so.0 senza chiamare dlclose
    // perché GTK registra callback interni nella libreria condivisa.
    unsafe {
        let handle = libc::dlopen(
            c"libgtk-layer-shell.so.0".as_ptr(),
            libc::RTLD_LAZY | libc::RTLD_LOCAL,
        );
        if handle.is_null() {
            return None;
        }

        let (
            Some(is_supported),
            Some(init_for_window),
            Some(set_namespace),
            Some(set_layer),
            Some(set_anchor),
            Some(set_margin),
            Some(set_exclusive_zone),
            Some(set_keyboard_mode),
        ) = (
            load_sym::<FnIsSupported>(handle, b"gtk_layer_is_supported\0"),
            load_sym::<FnInitForWindow>(handle, b"gtk_layer_init_for_window\0"),
            load_sym::<FnSetNamespace>(handle, b"gtk_layer_set_namespace\0"),
            load_sym::<FnSetLayer>(handle, b"gtk_layer_set_layer\0"),
            load_sym::<FnSetAnchor>(handle, b"gtk_layer_set_anchor\0"),
            load_sym::<FnSetMargin>(handle, b"gtk_layer_set_margin\0"),
            load_sym::<FnSetExclusiveZone>(handle, b"gtk_layer_set_exclusive_zone\0"),
            load_sym::<FnSetKeyboardMode>(handle, b"gtk_layer_set_keyboard_mode\0"),
        )
        else {
            return None;
        };

        if is_supported() == 0 {
            return None;
        }

        if gtk_win.is_realized() {
            gtk_win.unrealize();
        }

        let ptr = gtk_win.as_ptr().cast::<c_void>();
        init_for_window(ptr);
        set_namespace(ptr, c"roomie".as_ptr());
        set_layer(ptr, GTK_LAYER_SHELL_LAYER_TOP);
        set_anchor(ptr, GTK_LAYER_SHELL_EDGE_LEFT, 0);
        set_anchor(ptr, GTK_LAYER_SHELL_EDGE_RIGHT, 0);
        set_anchor(ptr, GTK_LAYER_SHELL_EDGE_TOP, 1);
        set_anchor(ptr, GTK_LAYER_SHELL_EDGE_BOTTOM, 0);
        set_margin(ptr, GTK_LAYER_SHELL_EDGE_TOP, 0);
        set_exclusive_zone(ptr, 0);
        set_keyboard_mode(ptr, GTK_LAYER_SHELL_KEYBOARD_MODE_ON_DEMAND);
        Some((set_keyboard_mode, set_layer))
    }
}

fn unload_kwin_script(conn: Option<&gtk::gio::DBusConnection>, script_name: &str) {
    if let Some(c) = conn {
        let params = (script_name,).to_variant();
        let res = c.call_sync(
            Some("org.kde.KWin"),
            "/Scripting",
            "org.kde.kwin.Scripting",
            "unloadScript",
            Some(&params),
            None,
            gtk::gio::DBusCallFlags::NONE,
            KWIN_DBUS_TIMEOUT_MSEC,
            gtk::gio::Cancellable::NONE,
        );
        if res.is_ok() {
            return;
        }
    }
    let _ = Command::new("qdbus6")
        .args([
            "org.kde.KWin",
            "/Scripting",
            "org.kde.kwin.Scripting.unloadScript",
            script_name,
        ])
        .output();
}

fn load_and_run_kwin_script(
    conn: Option<&gtk::gio::DBusConnection>,
    script_name: &str,
    script_content: &str,
) -> Option<PathBuf> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;

    let dir = private_runtime_dir();
    let script_path = dir.join(format!("roomie-{script_name}-{}.js", uuid::Uuid::new_v4()));
    let write_ok = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&script_path)
        .and_then(|mut f| f.write_all(script_content.as_bytes()))
        .is_ok();
    if !write_ok {
        let _ = std::fs::remove_file(&script_path);
        return None;
    }

    unload_kwin_script(conn, script_name);
    let path_str = script_path.to_string_lossy().into_owned();

    if let Some(c) = conn {
        let load_params = (path_str.as_str(), script_name).to_variant();
        let loaded = c.call_sync(
            Some("org.kde.KWin"),
            "/Scripting",
            "org.kde.kwin.Scripting",
            "loadScript",
            Some(&load_params),
            Some(gtk::glib::VariantTy::new("(i)").expect("valid variant signature")),
            gtk::gio::DBusCallFlags::NONE,
            KWIN_DBUS_TIMEOUT_MSEC,
            gtk::gio::Cancellable::NONE,
        );
        if let Ok(reply) = loaded {
            if let Some((script_id,)) = reply.get::<(i32,)>() {
                if script_id >= 0 {
                    let run_res = c.call_sync(
                        Some("org.kde.KWin"),
                        &format!("/Scripting/Script{script_id}"),
                        "org.kde.kwin.Script",
                        "run",
                        None,
                        None,
                        gtk::gio::DBusCallFlags::NONE,
                        KWIN_DBUS_TIMEOUT_MSEC,
                        gtk::gio::Cancellable::NONE,
                    );
                    if run_res.is_ok() {
                        return Some(script_path);
                    }
                    unload_kwin_script(Some(c), script_name);
                    let _ = std::fs::remove_file(&script_path);
                    return None;
                }
            }
        }
    }

    // Fallback CLI via qdbus6 se GIO D-Bus non è disponibile o restituisce errore.
    let load_out = Command::new("qdbus6")
        .args([
            "org.kde.KWin",
            "/Scripting",
            "org.kde.kwin.Scripting.loadScript",
            &path_str,
            script_name,
        ])
        .output();

    let Ok(out) = load_out else {
        let _ = std::fs::remove_file(&script_path);
        return None;
    };
    if !out.status.success() {
        let _ = std::fs::remove_file(&script_path);
        return None;
    }

    let Ok(script_id) = String::from_utf8_lossy(&out.stdout).trim().parse::<i32>() else {
        let _ = std::fs::remove_file(&script_path);
        return None;
    };
    if script_id < 0 {
        let _ = std::fs::remove_file(&script_path);
        return None;
    }

    let run_out = Command::new("qdbus6")
        .args([
            "org.kde.KWin",
            &format!("/Scripting/Script{script_id}"),
            "org.kde.kwin.Script.run",
        ])
        .output();

    if !matches!(run_out, Ok(ref r) if r.status.success()) {
        unload_kwin_script(None, script_name);
        let _ = std::fs::remove_file(&script_path);
        return None;
    }

    Some(script_path)
}

fn is_roomie_window_identifier(value: &str) -> bool {
    let lower = value.trim().to_ascii_lowercase();
    lower == "roomie" || lower == "app.roomie.desktop"
}

fn parse_hyprland_fullscreen(json: &str) -> bool {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return false;
    };
    let Some(obj) = value.as_object() else {
        return false;
    };
    for key in ["class", "initialClass"] {
        if let Some(cls) = obj.get(key).and_then(|v| v.as_str()) {
            if is_roomie_window_identifier(cls) {
                return false;
            }
        }
    }
    if let Some(fs) = obj.get("fullscreen") {
        if fs.as_bool() == Some(true) || fs.as_i64().is_some_and(|n| n > 0) {
            return true;
        }
    }
    obj.get("fullscreenClient")
        .and_then(|v| v.as_i64())
        .is_some_and(|n| n > 0)
}

fn find_focused_sway_node(node: &serde_json::Value) -> Option<&serde_json::Value> {
    if node.get("focused").and_then(|v| v.as_bool()) == Some(true) {
        return Some(node);
    }
    for key in ["nodes", "floating_nodes"] {
        if let Some(children) = node.get(key).and_then(|v| v.as_array()) {
            for child in children {
                if let Some(found) = find_focused_sway_node(child) {
                    return Some(found);
                }
            }
        }
    }
    None
}

fn parse_sway_tree_fullscreen(json: &str) -> bool {
    let Ok(root) = serde_json::from_str::<serde_json::Value>(json) else {
        return false;
    };
    let Some(focused) = find_focused_sway_node(&root) else {
        return false;
    };
    if let Some(app_id) = focused.get("app_id").and_then(|v| v.as_str()) {
        if is_roomie_window_identifier(app_id) {
            return false;
        }
    }
    if let Some(cls) = focused
        .get("window_properties")
        .and_then(|p| p.get("class"))
        .and_then(|v| v.as_str())
    {
        if is_roomie_window_identifier(cls) {
            return false;
        }
    }
    focused
        .get("fullscreen_mode")
        .and_then(|v| v.as_i64())
        .is_some_and(|m| m != 0)
}

fn parse_xprop_active_window_id(stdout: &str) -> Option<String> {
    let (_, after_hash) = stdout.split_once('#')?;
    let id = after_hash.split(',').next()?.trim();
    if id.is_empty() || !id.starts_with("0x") || id == "0x0" {
        return None;
    }
    if !id[2..].bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(id.to_string())
}

fn parse_xprop_window_fullscreen(stdout: &str) -> bool {
    for line in stdout.lines() {
        if line.contains("WM_CLASS") {
            let lower = line.to_ascii_lowercase();
            if lower.contains("\"roomie\"") || lower.contains("\"app.roomie.desktop\"") {
                return false;
            }
        }
    }
    stdout.contains("_NET_WM_STATE_FULLSCREEN")
}

fn probe_non_kwin_fullscreen() -> bool {
    if std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some() {
        let Ok(out) = Command::new("hyprctl")
            .args(["activewindow", "-j"])
            .output()
        else {
            return false;
        };
        return out.status.success()
            && parse_hyprland_fullscreen(&String::from_utf8_lossy(&out.stdout));
    }

    if std::env::var_os("SWAYSOCK").is_some() {
        let Ok(out) = Command::new("swaymsg").args(["-t", "get_tree"]).output() else {
            return false;
        };
        return out.status.success()
            && parse_sway_tree_fullscreen(&String::from_utf8_lossy(&out.stdout));
    }

    if std::env::var_os("WAYLAND_DISPLAY").is_none() && std::env::var_os("DISPLAY").is_some() {
        let Ok(active_out) = Command::new("xprop")
            .args(["-root", "_NET_ACTIVE_WINDOW"])
            .output()
        else {
            return false;
        };
        if !active_out.status.success() {
            return false;
        }
        let Some(win_id) =
            parse_xprop_active_window_id(&String::from_utf8_lossy(&active_out.stdout))
        else {
            return false;
        };
        let Ok(win_out) = Command::new("xprop")
            .args(["-id", &win_id, "_NET_WM_STATE", "WM_CLASS"])
            .output()
        else {
            return false;
        };
        return win_out.status.success()
            && parse_xprop_window_fullscreen(&String::from_utf8_lossy(&win_out.stdout));
    }

    false
}

/// Implementazione Linux (Wayland / KDE Plasma 6 primario, fallback Hyprland/Sway/X11).
pub struct LinuxOverlay {
    layer_shell_active: Arc<AtomicBool>,
    normal_window_active: Arc<AtomicBool>,
    anchored_supported: AtomicBool,
    layer_set_keyboard_mode: Arc<AtomicUsize>,
    layer_set_layer: Arc<AtomicUsize>,
    drawer_open: Arc<AtomicBool>,
    applied_open: Arc<AtomicBool>,
    input_region_gen: Arc<AtomicU64>,
    fullscreen_suppressed: Arc<AtomicBool>,
    dialog_lowered: Arc<AtomicBool>,
    kwin_script_path: Mutex<Option<PathBuf>>,
    kwin_fullscreen_active: Arc<AtomicBool>,
    kwin_fullscreen_probe_active: AtomicBool,
    kwin_fullscreen_script_path: Mutex<Option<PathBuf>>,
    fullscreen_dbus_registration: Mutex<Option<(gtk::gio::DBusConnection, gtk::gio::RegistrationId)>>,
}

impl Default for LinuxOverlay {
    fn default() -> Self {
        Self {
            layer_shell_active: Arc::new(AtomicBool::new(false)),
            normal_window_active: Arc::new(AtomicBool::new(false)),
            anchored_supported: AtomicBool::new(false),
            layer_set_keyboard_mode: Arc::new(AtomicUsize::new(0)),
            layer_set_layer: Arc::new(AtomicUsize::new(0)),
            drawer_open: Arc::new(AtomicBool::new(true)),
            applied_open: Arc::new(AtomicBool::new(true)),
            input_region_gen: Arc::new(AtomicU64::new(0)),
            fullscreen_suppressed: Arc::new(AtomicBool::new(false)),
            dialog_lowered: Arc::new(AtomicBool::new(false)),
            kwin_script_path: Mutex::new(None),
            kwin_fullscreen_active: Arc::new(AtomicBool::new(false)),
            kwin_fullscreen_probe_active: AtomicBool::new(false),
            kwin_fullscreen_script_path: Mutex::new(None),
            fullscreen_dbus_registration: Mutex::new(None),
        }
    }
}

fn install_kwin_fullscreen_probe_inner(
    flag: Arc<AtomicBool>,
) -> Option<(PathBuf, gtk::gio::DBusConnection, gtk::gio::RegistrationId)> {
    let conn =
        gtk::gio::bus_get_sync(gtk::gio::BusType::Session, gtk::gio::Cancellable::NONE).ok()?;
    let unique_name = conn.unique_name()?;
    let script_content = render_kwin_fullscreen_script(unique_name.as_str())?;
    let node_info = gtk::gio::DBusNodeInfo::for_xml(FULLSCREEN_DBUS_XML).ok()?;
    let iface_info = node_info.lookup_interface(FULLSCREEN_DBUS_INTERFACE)?;

    let reg_id = conn
        .register_object(FULLSCREEN_DBUS_PATH, &iface_info)
        .method_call(
            move |_conn, _sender, _path, _iface, method_name, parameters, invocation| {
                if method_name == "SetFullscreen" {
                    if let Some((active,)) = parameters.get::<(bool,)>() {
                        flag.store(active, Ordering::Release);
                    }
                    invocation.return_value(None);
                } else {
                    invocation.return_error(
                        gtk::gio::DBusError::UnknownMethod,
                        "Metodo sconosciuto",
                    );
                }
            },
        )
        .build()
        .ok()?;

    let Some(script_path) =
        load_and_run_kwin_script(Some(&conn), KWIN_FULLSCREEN_SCRIPT_NAME, &script_content)
    else {
        let _ = conn.unregister_object(reg_id);
        return None;
    };

    Some((script_path, conn, reg_id))
}

impl LinuxOverlay {
    fn install_kwin_top_anchor_script(&self) -> bool {
        if !is_kde_session() {
            return false;
        }
        let conn = gtk::gio::bus_get_sync(gtk::gio::BusType::Session, gtk::gio::Cancellable::NONE)
            .ok();
        let Some(script_path) =
            load_and_run_kwin_script(conn.as_ref(), KWIN_ANCHOR_SCRIPT_NAME, KWIN_ANCHOR_SCRIPT_JS)
        else {
            return false;
        };
        if let Ok(mut guard) = self.kwin_script_path.lock() {
            if let Some(prev) = guard.replace(script_path) {
                let _ = std::fs::remove_file(prev);
            }
        }
        true
    }

    fn install_kwin_fullscreen_probe_on_window(&self, window: &tauri::WebviewWindow) -> bool {
        if !is_kde_session() || self.kwin_fullscreen_probe_active.load(Ordering::Acquire) {
            return self.kwin_fullscreen_probe_active.load(Ordering::Acquire);
        }
        let flag = Arc::clone(&self.kwin_fullscreen_active);
        let (tx, rx) = std::sync::mpsc::channel();
        let res = run_on_gtk_main_sync(window, move || {
            let result = install_kwin_fullscreen_probe_inner(flag);
            let _ = tx.send(result);
            Ok(())
        });
        if res.is_err() {
            return false;
        }
        let Ok(Some((script_path, conn, reg_id))) = rx.try_recv() else {
            return false;
        };
        if let Ok(mut guard) = self.kwin_fullscreen_script_path.lock() {
            if let Some(prev) = guard.replace(script_path) {
                let _ = std::fs::remove_file(prev);
            }
        }
        if let Ok(mut guard) = self.fullscreen_dbus_registration.lock() {
            if let Some((prev_conn, prev_reg)) = guard.replace((conn, reg_id)) {
                let _ = prev_conn.unregister_object(prev_reg);
            }
        }
        self.kwin_fullscreen_probe_active
            .store(true, Ordering::Release);
        true
    }

    fn unload_kwin_anchor_script(&self) {
        let dbus_conn = self
            .fullscreen_dbus_registration
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|(c, _)| c.clone()));
        let anchor_path = self.kwin_script_path.lock().ok().and_then(|mut g| g.take());
        if anchor_path.is_some() || is_kde_session() {
            unload_kwin_script(dbus_conn.as_ref(), KWIN_ANCHOR_SCRIPT_NAME);
        }
        if let Some(path) = anchor_path {
            let _ = std::fs::remove_file(path);
        }
    }

    fn configure_as_normal_window(
        &self,
        window: &tauri::WebviewWindow,
        _initial_height_px: u16,
    ) -> AppResult<()> {
        self.unload_kwin_anchor_script();
        self.input_region_gen.fetch_add(1, Ordering::AcqRel);
        self.normal_window_active.store(true, Ordering::Release);
        self.layer_shell_active.store(false, Ordering::Relaxed);
        self.drawer_open.store(true, Ordering::Relaxed);
        self.applied_open.store(true, Ordering::Release);
        if is_kde_session() && !self.kwin_fullscreen_probe_active.load(Ordering::Acquire) {
            let _ = self.install_kwin_fullscreen_probe_on_window(window);
        }
        Ok(())
    }

    fn attach_non_layer_shell_drawer(
        &self,
        window: &tauri::WebviewWindow,
        initial_height_px: u16,
    ) -> AppResult<()> {
        let on_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
        self.normal_window_active.store(false, Ordering::Release);
        let win = window.clone();
        run_on_gtk_main_sync(window, move || {
            let _ = win.set_title("roomie");
            let _ = win.set_decorations(false);
            let _ = win.set_shadow(false);
            let _ = win.set_resizable(false);
            if let Ok(gtk_win) = win.gtk_window() {
                gtk_win.set_decorated(false);
                gtk_win.set_resizable(false);
            }
            let mut s = resize_and_center_top_edge(&win, initial_height_px)?;
            if let Some((w, h)) = s {
                apply_gtk_size_request(&win, w, h);
            }
            win.set_always_on_top(true)
                .map_err(|e| AppError::Platform(e.to_string()))?;
            win.set_skip_taskbar(true)
                .map_err(|e| AppError::Platform(e.to_string()))?;
            let _ = win.set_visible_on_all_workspaces(true);
            if !win.is_visible().unwrap_or(false) {
                win.show().map_err(|e| AppError::Platform(e.to_string()))?;
            }
            if s.is_none() {
                s = resize_and_center_top_edge(&win, initial_height_px)?;
                if let Some((w, h)) = s {
                    apply_gtk_size_request(&win, w, h);
                }
            }
            let _ = position_top_center_with_width(&win, s.map(|(w, _)| w));
            apply_gtk_input_region(&win, true, false);
            Ok(())
        })?;
        if is_kde_session() && !self.kwin_fullscreen_probe_active.load(Ordering::Acquire) {
            let _ = self.install_kwin_fullscreen_probe_on_window(window);
        }
        if on_wayland && !self.install_kwin_top_anchor_script() {
            // Segnala il fallback: `create_or_replace_main_window` ricreerà la finestra
            // come vera finestra OS decorata e ridimensionabile.
            self.anchored_supported.store(false, Ordering::Release);
            self.normal_window_active.store(true, Ordering::Release);
            return Ok(());
        }
        self.anchored_supported.store(true, Ordering::Release);
        self.input_region_gen.fetch_add(1, Ordering::AcqRel);
        self.drawer_open.store(true, Ordering::Relaxed);
        self.applied_open.store(true, Ordering::Release);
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
        let layer_shell = self.layer_shell_active.load(Ordering::Relaxed);
        let set_kb_addr = self.layer_set_keyboard_mode.load(Ordering::Relaxed);
        let set_layer_addr = self.layer_set_layer.load(Ordering::Relaxed);
        let win = window.clone();
        run_on_gtk_main(window, move || {
            apply_linux_overlay_interaction(
                &win,
                is_open,
                fullscreen_suppressed,
                dialog_lowered,
                layer_shell,
                set_kb_addr,
                set_layer_addr,
            );
        })
    }
}

const ROOMIE_GTK_SCROLLBAR_CSS: &str = r#"
scrollbar,
scrollbar.vertical,
scrollbar.horizontal,
scrollbar trough,
scrollbar.vertical trough,
scrollbar.horizontal trough,
scrollbar:hover trough,
scrollbar.vertical:hover trough,
scrollbar.horizontal:hover trough {
  background-color: transparent;
  background-image: none;
  border: none;
  box-shadow: none;
  padding: 0;
  margin: 0;
}

scrollbar.vertical slider,
scrollbar.vertical:hover slider,
scrollbar.vertical slider:hover,
scrollbar.vertical slider:active {
  min-width: 6px;
  min-height: 28px;
  margin: 0;
  border: none;
  box-shadow: none;
  border-radius: 9999px;
  background-image: none;
}

scrollbar.horizontal slider,
scrollbar.horizontal:hover slider,
scrollbar.horizontal slider:hover,
scrollbar.horizontal slider:active {
  min-height: 6px;
  min-width: 28px;
  margin: 0;
  border: none;
  box-shadow: none;
  border-radius: 9999px;
  background-image: none;
}

scrollbar slider {
  background-color: rgba(148, 163, 184, 0.28);
}

scrollbar slider:hover,
scrollbar slider:active {
  background-color: rgba(148, 163, 184, 0.48);
}
"#;

static GTK_SCROLLBARS_CONFIGURED: Once = Once::new();

fn configure_gtk_scrollbars(window: &tauri::WebviewWindow) {
    GTK_SCROLLBARS_CONFIGURED.call_once(|| {
        let _ = run_on_gtk_main_sync(window, || {
            if let Some(settings) = gtk::Settings::default() {
                settings.set_property("gtk-overlay-scrolling", false);
            }
            if let Some(screen) = gtk::gdk::Screen::default() {
                let provider = gtk::CssProvider::new();
                if provider
                    .load_from_data(ROOMIE_GTK_SCROLLBAR_CSS.as_bytes())
                    .is_ok()
                {
                    gtk::StyleContext::add_provider_for_screen(
                        &screen,
                        &provider,
                        gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
                    );
                }
            }
            Ok(())
        });
    });
}

impl PlatformOverlay for LinuxOverlay {
    fn backend(&self) -> OverlayBackend {
        if self.normal_window_active.load(Ordering::Acquire) {
            OverlayBackend::NormalWindow
        } else if self.layer_shell_active.load(Ordering::Relaxed) {
            OverlayBackend::LayerShell
        } else {
            OverlayBackend::LinuxFallback
        }
    }

    fn supports_anchored_drawer(&self) -> bool {
        self.anchored_supported.load(Ordering::Acquire)
    }

    fn can_anchor_drawer(&self) -> bool {
        let on_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
        let on_kde = is_kde_session();
        if on_wayland && !on_kde {
            return is_gtk_layer_shell_supported();
        }
        true
    }

    fn prepare_window_recreate(&self, prefer_normal_window: bool) {
        self.unload_kwin_anchor_script();
        self.input_region_gen.fetch_add(1, Ordering::AcqRel);
        self.layer_shell_active.store(false, Ordering::Relaxed);
        self.layer_set_keyboard_mode.store(0, Ordering::Relaxed);
        self.layer_set_layer.store(0, Ordering::Relaxed);
        self.normal_window_active
            .store(prefer_normal_window, Ordering::Release);
        self.applied_open
            .store(self.drawer_open.load(Ordering::Acquire), Ordering::Release);
    }

    fn configure_top_edge_window(
        &self,
        window: &tauri::WebviewWindow,
        initial_height_px: u16,
    ) -> AppResult<()> {
        self.configure_window(window, initial_height_px, false)
    }

    fn configure_window(
        &self,
        window: &tauri::WebviewWindow,
        initial_height_px: u16,
        prefer_normal_window: bool,
    ) -> AppResult<()> {
        configure_gtk_scrollbars(window);
        let on_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
        let on_kde = is_kde_session();

        if on_wayland && !on_kde {
            let layer_ok = is_gtk_layer_shell_supported();
            self.anchored_supported.store(layer_ok, Ordering::Release);
            if !layer_ok || prefer_normal_window {
                return self.configure_as_normal_window(window, initial_height_px);
            }
            let win = window.clone();
            let initial_open = self.drawer_open.load(Ordering::Relaxed);
            let fullscreen_suppressed = self.fullscreen_suppressed.load(Ordering::Acquire);
            let (tx, rx) = std::sync::mpsc::channel::<Option<(usize, usize)>>();
            let res = run_on_gtk_main_sync(window, move || {
                if let Some((set_keyboard_mode, set_layer)) = try_attach_gtk_layer_shell(&win) {
                    let sized = resize_and_center_top_edge(&win, initial_height_px)?;
                    if let Some((w, h)) = sized {
                        apply_gtk_size_request(&win, w, h);
                    }
                    win.set_always_on_top(true)
                        .map_err(|e| AppError::Platform(e.to_string()))?;
                    win.set_skip_taskbar(true)
                        .map_err(|e| AppError::Platform(e.to_string()))?;
                    let _ = win.set_visible_on_all_workspaces(true);
                    win.show().map_err(|e| AppError::Platform(e.to_string()))?;
                    apply_gtk_input_region(&win, initial_open, fullscreen_suppressed);
                    let _ = tx.send(Some((set_keyboard_mode as usize, set_layer as usize)));
                } else {
                    let _ = tx.send(None);
                }
                Ok(())
            });
            res?;
            if let Ok(Some((set_kb_addr, set_layer_addr))) = rx.try_recv() {
                self.layer_set_keyboard_mode
                    .store(set_kb_addr, Ordering::Relaxed);
                self.layer_set_layer
                    .store(set_layer_addr, Ordering::Relaxed);
                self.layer_shell_active.store(true, Ordering::Relaxed);
                self.input_region_gen.fetch_add(1, Ordering::AcqRel);
                self.applied_open.store(initial_open, Ordering::Release);
                return Ok(());
            }
            self.anchored_supported.store(false, Ordering::Release);
            return self.configure_as_normal_window(window, initial_height_px);
        }

        // X11 o KDE Plasma 6 (script KWin)
        self.anchored_supported.store(true, Ordering::Release);
        if on_kde && !self.kwin_fullscreen_probe_active.load(Ordering::Acquire) {
            let _ = self.install_kwin_fullscreen_probe_on_window(window);
        }
        if prefer_normal_window {
            return self.configure_as_normal_window(window, initial_height_px);
        }
        self.attach_non_layer_shell_drawer(window, initial_height_px)
    }

    fn apply_window_mode(
        &self,
        _window: &tauri::WebviewWindow,
        _prefer_normal_window: bool,
        _height_px: u16,
    ) -> AppResult<bool> {
        // Su Linux il cambio modalità ricrea la finestra con `WebviewWindowBuilder`
        // per evitare il titolo CSD `EventBox` permanente di `tao` su Wayland.
        Ok(false)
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
            // Se il drawer viene riaperto prima che scada il timer di collasso,
            // maschera input, titolo KWin e focus sono già attivi: evitiamo lavoro ridondante.
            if self.applied_open.load(Ordering::Acquire) {
                return Ok(());
            }
            return self.sync_overlay_interaction(window);
        }

        if !was_open && !self.applied_open.load(Ordering::Acquire) {
            return Ok(());
        }

        // Ritarda l'aggiornamento di titolo KWin, focus e maschera input fino al termine
        // della transizione CSS così da non interrompere il frame clock durante lo scorrimento.
        let win = window.clone();
        let input_region_gen = Arc::clone(&self.input_region_gen);
        let normal_window_active = Arc::clone(&self.normal_window_active);
        let drawer_open = Arc::clone(&self.drawer_open);
        let applied_open = Arc::clone(&self.applied_open);
        let fullscreen_suppressed = Arc::clone(&self.fullscreen_suppressed);
        let dialog_lowered = Arc::clone(&self.dialog_lowered);
        let layer_shell_active = Arc::clone(&self.layer_shell_active);
        let layer_set_keyboard_mode = Arc::clone(&self.layer_set_keyboard_mode);
        let layer_set_layer = Arc::clone(&self.layer_set_layer);

        run_on_gtk_main(window, move || {
            gtk::glib::timeout_add_local_once(
                std::time::Duration::from_millis(DRAWER_CLOSE_ANIMATION_MS),
                move || {
                    if input_region_gen.load(Ordering::Acquire) != gen
                        || normal_window_active.load(Ordering::Acquire)
                        || drawer_open.load(Ordering::Acquire)
                    {
                        return;
                    }
                    applied_open.store(false, Ordering::Release);
                    apply_linux_overlay_interaction(
                        &win,
                        false,
                        fullscreen_suppressed.load(Ordering::Acquire),
                        dialog_lowered.load(Ordering::Acquire),
                        layer_shell_active.load(Ordering::Relaxed),
                        layer_set_keyboard_mode.load(Ordering::Relaxed),
                        layer_set_layer.load(Ordering::Relaxed),
                    );
                },
            );
        })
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
        let win = window.clone();
        let is_open = self.drawer_open.load(Ordering::Relaxed);
        let fullscreen_suppressed = self.fullscreen_suppressed.load(Ordering::Acquire);
        run_on_gtk_main(window, move || {
            let Some(monitor) = resolve_target_monitor(&win) else {
                return;
            };
            let scale = safe_scale_factor(monitor.scale_factor());
            let mon_size = monitor.size();
            let (target_w, target_h) = compute_top_drawer_size(
                mon_size.width as f64 / scale,
                mon_size.height as f64 / scale,
                height_px,
            );

            let needs_resize = match win.outer_size() {
                Ok(size) => {
                    let curr_w = size.width as f64 / scale;
                    let curr_h = size.height as f64 / scale;
                    (curr_w - target_w).abs() > 2.0 || (curr_h - target_h).abs() > 2.0
                }
                Err(_) => true,
            };

            if needs_resize {
                apply_gtk_size_request(&win, target_w, target_h);
                if let Ok(Some(_)) = resize_and_center_top_edge(&win, height_px) {
                    apply_gtk_input_region(&win, is_open, fullscreen_suppressed);
                }
            }
        })
    }

    fn set_vertical_resize_active(
        &self,
        window: &tauri::WebviewWindow,
        active: bool,
        height_px: u16,
    ) -> AppResult<Option<u16>> {
        if self.normal_window_active.load(Ordering::Acquire) {
            return Ok(None);
        }
        if active {
            if let Some(monitor) = resolve_target_monitor(window) {
                let scale = safe_scale_factor(monitor.scale_factor());
                let mon_size = monitor.size();
                let max_h = crate::platform::compute_max_window_height(mon_size.height as f64 / scale);
                let clamped_h = (max_h - 16.0)
                    .max(360.0)
                    .min(f64::from(crate::drawer::MAX_DRAWER_HEIGHT_PX)) as u16;
                let _ = self.sync_window_geometry(window, clamped_h);
                return Ok(Some(clamped_h));
            }
            return Ok(None);
        }
        self.sync_window_geometry(window, height_px)?;
        Ok(None)
    }

    fn show_drawer(&self, window: &tauri::WebviewWindow) -> AppResult<()> {
        let win = window.clone();
        run_on_gtk_main_sync(window, move || {
            win.show().map_err(|e| AppError::Platform(e.to_string()))
        })
    }

    fn hide_drawer(&self, window: &tauri::WebviewWindow) -> AppResult<()> {
        let win = window.clone();
        run_on_gtk_main_sync(window, move || {
            win.hide().map_err(|e| AppError::Platform(e.to_string()))
        })
    }

    fn focus_window(
        &self,
        window: &tauri::WebviewWindow,
        activation_token: Option<&str>,
    ) -> AppResult<()> {
        let win = window.clone();
        let is_normal = self.is_normal_window();
        let token = activation_token.map(str::to_string);
        run_on_gtk_main(window, move || {
            if let Ok(gtk_win) = win.gtk_window() {
                if let Some(ref startup_id) = token {
                    gtk_win.set_startup_id(startup_id);
                }
                if !is_normal {
                    gtk_win.set_accept_focus(true);
                }
                let _ = win.unminimize();
                if is_normal || !win.is_visible().unwrap_or(false) {
                    let _ = win.show();
                }
                gtk_win.present();
            } else {
                let _ = win.unminimize();
                if is_normal || !win.is_visible().unwrap_or(false) {
                    let _ = win.show();
                }
            }
            let _ = win.set_focus();
        })
    }

    fn cleanup(&self) {
        let dbus_reg = self
            .fullscreen_dbus_registration
            .lock()
            .ok()
            .and_then(|mut g| g.take());
        let conn_ref = dbus_reg.as_ref().map(|(c, _)| c);

        let anchor_path = self.kwin_script_path.lock().ok().and_then(|mut g| g.take());
        if let Some(path) = anchor_path {
            unload_kwin_script(conn_ref, KWIN_ANCHOR_SCRIPT_NAME);
            let _ = std::fs::remove_file(path);
        }

        let fs_path = self
            .kwin_fullscreen_script_path
            .lock()
            .ok()
            .and_then(|mut g| g.take());
        if let Some(path) = fs_path {
            unload_kwin_script(conn_ref, KWIN_FULLSCREEN_SCRIPT_NAME);
            let _ = std::fs::remove_file(path);
        }

        if let Some((conn, reg_id)) = dbus_reg {
            let _ = conn.unregister_object(reg_id);
        }
        self.kwin_fullscreen_probe_active
            .store(false, Ordering::Release);
    }

    fn is_fullscreen_active(&self) -> bool {
        if self.kwin_fullscreen_probe_active.load(Ordering::Acquire) {
            return self.kwin_fullscreen_active.load(Ordering::Acquire);
        }
        probe_non_kwin_fullscreen()
    }
}

/// Implementazione Linux (Wayland / X11) della coda audio, notifiche, keyring e single-instance.
const SINGLE_INSTANCE_LOCK_FILE: &str = "roomie-single-instance.lock";
const SINGLE_INSTANCE_SOCK_FILE: &str = "roomie-single-instance.sock";

struct OwnedFd(std::os::unix::io::RawFd);

impl Drop for OwnedFd {
    fn drop(&mut self) {
        if self.0 >= 0 {
            // SAFETY: `self.0` è posseduto esclusivamente da questo wrapper.
            unsafe {
                libc::close(self.0);
            }
        }
    }
}

struct LinuxSingleInstanceInner {
    wake_write_fd: Option<OwnedFd>,
    thread: Option<std::thread::JoinHandle<()>>,
    sock_path: PathBuf,
    _lock_file: std::fs::File,
}

struct LinuxSingleInstanceGuard {
    dispatcher: Arc<crate::platform::SingleInstanceDispatcher>,
    stopped: Arc<AtomicBool>,
    inner: Mutex<Option<LinuxSingleInstanceInner>>,
}

impl crate::platform::SingleInstanceGuard for LinuxSingleInstanceGuard {
    fn set_activation_handler(&self, handler: crate::platform::SingleInstanceCallback) {
        self.dispatcher.set_handler(handler);
    }

    fn shutdown(&self) {
        self.stopped.store(true, Ordering::Release);
        let Some(mut inner) = self.inner.lock().ok().and_then(|mut g| g.take()) else {
            return;
        };
        if let Some(wake_fd) = inner.wake_write_fd.take() {
            let byte: u8 = 1;
            // SAFETY: `wake_fd.0` è il write-end valido di una self-pipe non bloccante.
            unsafe {
                let _ = libc::write(wake_fd.0, (&byte as *const u8).cast::<c_void>(), 1);
            }
            drop(wake_fd);
        }
        if let Some(handle) = inner.thread.take() {
            let _ = handle.join();
        }
        let _ = std::fs::remove_file(&inner.sock_path);
        // `inner._lock_file` viene chiuso e sbloccato qui, dopo la rimozione del socket.
    }
}

impl Drop for LinuxSingleInstanceGuard {
    fn drop(&mut self) {
        crate::platform::SingleInstanceGuard::shutdown(self);
    }
}

fn verify_unix_peer_same_uid(stream: &std::os::unix::net::UnixStream) -> bool {
    use std::os::unix::io::AsRawFd;
    let mut cred = libc::ucred {
        pid: 0,
        uid: u32::MAX,
        gid: u32::MAX,
    };
    let mut len = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
    // SAFETY: `stream` è un socket Unix valido e `cred`/`len` sono inizializzati correttamente.
    let rc = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            (&mut cred as *mut libc::ucred).cast::<c_void>(),
            &mut len,
        )
    };
    if rc != 0 || (len as usize) < std::mem::size_of::<libc::ucred>() {
        return false;
    }
    let euid = unsafe { libc::geteuid() };
    cred.uid == euid
}

fn notify_running_linux_instance(sock_path: &Path, activation_token: Option<&str>) {
    use std::io::Write;
    let payload = crate::platform::format_single_instance_activate_command(activation_token);
    for attempt in 0..10 {
        match std::os::unix::net::UnixStream::connect(sock_path) {
            Ok(mut stream) => {
                let _ = stream.set_write_timeout(Some(std::time::Duration::from_millis(500)));
                let _ = stream.write_all(payload.as_bytes());
                let _ = stream.flush();
                let _ = stream.shutdown(std::net::Shutdown::Write);
                return;
            }
            Err(_) => {
                if attempt + 1 < 10 {
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
            }
        }
    }
    eprintln!(
        "roomie: istanza primaria attiva ma impossibile contattare {}",
        sock_path.display()
    );
}

fn acquire_single_instance_in_dir(
    dir: &Path,
    activate_existing: bool,
    activation_token: Option<String>,
) -> crate::platform::SingleInstanceAcquisition {
    use std::io::Read;
    use std::os::unix::fs::OpenOptionsExt;
    use std::os::unix::io::AsRawFd;

    if !crate::platform::is_safe_private_dir(dir) {
        eprintln!(
            "roomie: directory runtime non sicura per lock single-instance: {}",
            dir.display()
        );
        return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
            crate::platform::NoopSingleInstanceGuard,
        ));
    }

    let lock_path = dir.join(SINGLE_INSTANCE_LOCK_FILE);
    let sock_path = dir.join(SINGLE_INSTANCE_SOCK_FILE);
    let lock_file = match std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(&lock_path)
    {
        Ok(f) => f,
        Err(err) => {
            eprintln!(
                "roomie: impossibile aprire lock single-instance {}: {err}",
                lock_path.display()
            );
            return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
                crate::platform::NoopSingleInstanceGuard,
            ));
        }
    };

    // SAFETY: `lock_file` è un fd valido aperto in questa funzione.
    let flock_rc = unsafe { libc::flock(lock_file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
    if flock_rc < 0 {
        let errno = std::io::Error::last_os_error().raw_os_error();
        if errno == Some(libc::EWOULDBLOCK) {
            if activate_existing {
                notify_running_linux_instance(&sock_path, activation_token.as_deref());
            }
            return crate::platform::SingleInstanceAcquisition::Secondary;
        }
        eprintln!(
            "roomie: errore flock single-instance: {}",
            std::io::Error::last_os_error()
        );
        return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
            crate::platform::NoopSingleInstanceGuard,
        ));
    }

    // Siamo l'istanza primaria: tenere `lock_file` aperto serializza la rimozione dello stale socket.
    let _ = std::fs::remove_file(&sock_path);
    let listener = match std::os::unix::net::UnixListener::bind(&sock_path) {
        Ok(l) => l,
        Err(err) => {
            eprintln!(
                "roomie: impossibile creare socket single-instance {}: {err}",
                sock_path.display()
            );
            return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
                crate::platform::NoopSingleInstanceGuard,
            ));
        }
    };
    crate::platform::restrict_private_file_permissions(&sock_path);
    if let Err(err) = listener.set_nonblocking(true) {
        eprintln!("roomie: impossibile impostare socket non-bloccante: {err}");
        let _ = std::fs::remove_file(&sock_path);
        return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
            crate::platform::NoopSingleInstanceGuard,
        ));
    }

    let mut fds = [-1i32; 2];
    // SAFETY: `fds` è un array valido di 2 `c_int`.
    if unsafe { libc::pipe2(fds.as_mut_ptr(), libc::O_CLOEXEC | libc::O_NONBLOCK) } != 0 {
        eprintln!(
            "roomie: impossibile creare pipe wakeup single-instance: {}",
            std::io::Error::last_os_error()
        );
        let _ = std::fs::remove_file(&sock_path);
        return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
            crate::platform::NoopSingleInstanceGuard,
        ));
    }
    let wake_read_fd = OwnedFd(fds[0]);
    let wake_write_fd = OwnedFd(fds[1]);

    let dispatcher = Arc::new(crate::platform::SingleInstanceDispatcher::new());
    let stopped = Arc::new(AtomicBool::new(false));
    let dispatcher_thread = Arc::clone(&dispatcher);
    let stopped_thread = Arc::clone(&stopped);

    let thread = match std::thread::Builder::new()
        .name("roomie-single-instance".into())
        .spawn(move || {
            let _wake_read_guard = wake_read_fd;
            loop {
                if stopped_thread.load(Ordering::Acquire) {
                    break;
                }
                let mut pfds = [
                    libc::pollfd {
                        fd: listener.as_raw_fd(),
                        events: libc::POLLIN,
                        revents: 0,
                    },
                    libc::pollfd {
                        fd: _wake_read_guard.0,
                        events: libc::POLLIN,
                        revents: 0,
                    },
                ];
                // SAFETY: `pfds` è un array valido di lunghezza 2.
                let rc = unsafe { libc::poll(pfds.as_mut_ptr(), 2, -1) };
                if rc < 0 {
                    if std::io::Error::last_os_error().raw_os_error() == Some(libc::EINTR) {
                        continue;
                    }
                    break;
                }
                if stopped_thread.load(Ordering::Acquire) || pfds[1].revents != 0 {
                    break;
                }
                if (pfds[0].revents & libc::POLLIN) != 0 {
                    loop {
                        match listener.accept() {
                            Ok((stream, _)) => {
                                if !verify_unix_peer_same_uid(&stream) {
                                    continue;
                                }
                                let _ = stream
                                    .set_read_timeout(Some(std::time::Duration::from_millis(500)));
                                let mut buf = Vec::with_capacity(128);
                                if stream.take(512).read_to_end(&mut buf).is_ok() {
                                    let raw = String::from_utf8_lossy(&buf);
                                    if let Some(token) =
                                        crate::platform::parse_single_instance_command(&raw)
                                    {
                                        dispatcher_thread.dispatch(token);
                                    }
                                }
                            }
                            Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => break,
                            Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
                            Err(_) => break,
                        }
                    }
                }
            }
        }) {
        Ok(t) => t,
        Err(err) => {
            eprintln!("roomie: impossibile avviare thread single-instance: {err}");
            let _ = std::fs::remove_file(&sock_path);
            return crate::platform::SingleInstanceAcquisition::Primary(Box::new(
                crate::platform::NoopSingleInstanceGuard,
            ));
        }
    };

    crate::platform::SingleInstanceAcquisition::Primary(Box::new(LinuxSingleInstanceGuard {
        dispatcher,
        stopped,
        inner: Mutex::new(Some(LinuxSingleInstanceInner {
            wake_write_fd: Some(wake_write_fd),
            thread: Some(thread),
            sock_path,
            _lock_file: lock_file,
        })),
    }))
}

pub(crate) fn acquire_single_instance(
    activate_existing: bool,
) -> crate::platform::SingleInstanceAcquisition {
    let raw_token = std::env::var("XDG_ACTIVATION_TOKEN")
        .ok()
        .or_else(|| std::env::var("DESKTOP_STARTUP_ID").ok());
    let token = crate::platform::sanitize_activation_token(raw_token.as_deref());
    acquire_single_instance_in_dir(&private_runtime_dir(), activate_existing, token)
}

/// Lettura/scrittura clipboard opt-in su Linux (`wl-paste`/`wl-copy`, fallback `xclip`).
pub struct LinuxClipboard;

impl ClipboardBackend for LinuxClipboard {
    fn read_text(&self) -> AppResult<String> {
        if let Ok(out) = Command::new("wl-paste").arg("--no-newline").output() {
            if out.status.success() {
                return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
            }
        }
        if let Ok(out) = Command::new("xclip")
            .args(["-o", "-selection", "clipboard"])
            .output()
        {
            if out.status.success() {
                return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
            }
        }
        Err(AppError::Platform(
            "impossibile leggere la clipboard (installare wl-clipboard o xclip)".into(),
        ))
    }

    fn write_text(&self, text: &str) -> AppResult<()> {
        use std::io::Write;
        use std::process::Stdio;

        let candidates: &[(&str, &[&str])] = &[
            ("wl-copy", &[]),
            ("xclip", &["-i", "-selection", "clipboard"]),
        ];
        for (bin, args) in candidates {
            if let Ok(mut child) = Command::new(bin)
                .args(*args)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                if let Some(mut stdin) = child.stdin.take() {
                    let _ = stdin.write_all(text.as_bytes());
                }
                if matches!(child.wait(), Ok(status) if status.success()) {
                    return Ok(());
                }
            }
        }
        Err(AppError::Platform(
            "impossibile scrivere nella clipboard".into(),
        ))
    }
}

/// Lettura opt-in del titolo della finestra attiva su Linux (X11/xdotool o kdotool).
pub struct LinuxActiveWindow;

impl ActiveWindowBackend for LinuxActiveWindow {
    fn active_window_title(&self) -> AppResult<String> {
        for (bin, args) in [
            ("kdotool", &["getactivewindow", "getwindowname"][..]),
            ("xdotool", &["getactivewindow", "getwindowname"][..]),
        ] {
            if let Ok(out) = Command::new(bin).args(args).output() {
                if out.status.success() {
                    let title = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if !title.is_empty() {
                        return Ok(title);
                    }
                }
            }
        }
        Err(AppError::Platform(
            "titolo finestra attiva non disponibile (richiede kdotool su Wayland o xdotool su X11)"
                .into(),
        ))
    }
}

/// Notifiche desktop Linux via `notify-send`.
pub struct LinuxNotifications;

const MAX_CONCURRENT_NOTIFY_WAITS: usize = 16;
static ACTIVE_NOTIFY_WAITS: AtomicUsize = AtomicUsize::new(0);

struct NotifyWaitGuard;

impl NotifyWaitGuard {
    fn try_acquire() -> Option<Self> {
        let mut current = ACTIVE_NOTIFY_WAITS.load(Ordering::Relaxed);
        loop {
            if current >= MAX_CONCURRENT_NOTIFY_WAITS {
                return None;
            }
            match ACTIVE_NOTIFY_WAITS.compare_exchange_weak(
                current,
                current + 1,
                Ordering::AcqRel,
                Ordering::Relaxed,
            ) {
                Ok(_) => return Some(Self),
                Err(actual) => current = actual,
            }
        }
    }
}

impl Drop for NotifyWaitGuard {
    fn drop(&mut self) {
        ACTIVE_NOTIFY_WAITS.fetch_sub(1, Ordering::AcqRel);
    }
}

fn escape_notify_body(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
    }
    out
}

impl NotificationBackend for LinuxNotifications {
    fn notify(&self, title: &str, body: &str, session_id: Option<&str>) -> AppResult<()> {
        let safe_body = escape_notify_body(body);
        let mut cmd = Command::new("notify-send");
        cmd.arg("--app-name=roomie");
        if let Some(id) = session_id {
            cmd.arg(format!("--hint=string:x-roomie-session:{id}"));
        }
        cmd.arg("--").arg(title).arg(safe_body);
        let status = cmd
            .status()
            .map_err(|e| AppError::Platform(format!("notify-send non disponibile: {e}")))?;
        if !status.success() {
            return Err(AppError::Platform("invio notifica OS fallito".into()));
        }
        Ok(())
    }

    fn notify_with_action(
        &self,
        title: &str,
        body: &str,
        session_id: Option<&str>,
        on_click: Option<crate::platform::NotificationClickCallback>,
    ) -> AppResult<()> {
        let (Some(sid), Some(cb)) = (session_id.map(str::to_string), on_click) else {
            return self.notify(title, body, session_id);
        };
        let Some(guard) = NotifyWaitGuard::try_acquire() else {
            return self.notify(title, body, session_id);
        };
        let title_owned = title.to_string();
        let body_owned = escape_notify_body(body);
        let raw_body_owned = body.to_string();
        let spawn_res = std::thread::Builder::new()
            .name("roomie-notify-click".into())
            .spawn(move || {
                let _guard = guard;
                let output = Command::new("notify-send")
                    .arg("--app-name=roomie")
                    .arg("--wait")
                    .arg("--action=open=Open")
                    .arg(format!("--hint=string:x-roomie-session:{sid}"))
                    .arg("--")
                    .arg(&title_owned)
                    .arg(&body_owned)
                    .output();
                match output {
                    Ok(out) if out.status.success() => {
                        let chosen = String::from_utf8_lossy(&out.stdout).trim().to_string();
                        if chosen == "open" || chosen == "default" {
                            (cb)(sid);
                        }
                    }
                    _ => {
                        let _ = LinuxNotifications.notify(&title_owned, &raw_body_owned, Some(&sid));
                    }
                }
            });
        if spawn_res.is_err() {
            return self.notify(title, body, session_id);
        }
        Ok(())
    }
}

/// Accesso al Secret Service Linux (`roomie`).
/// Usa il crate `keyring` quando la feature `native-keyring` è abilitata; altrimenti
/// delega a `secret-tool` (libsecret). Nessun segreto viene mai loggato o salvato su disco.
pub struct LinuxKeyring;

impl KeyringBackend for LinuxKeyring {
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
            let out = Command::new("secret-tool")
                .args(["lookup", "--", "service", KEYRING_SERVICE, "account", account])
                .output()
                .map_err(|e| AppError::Keyring(format!("secret-tool non disponibile: {e}")))?;
            if out.status.success() {
                let value = String::from_utf8_lossy(&out.stdout)
                    .trim_end_matches(['\r', '\n'])
                    .to_string();
                if value.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(value))
                }
            } else {
                Ok(None)
            }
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
            use std::io::Write;
            use std::process::Stdio;

            let label = format!("roomie ({account})");
            let mut child = Command::new("secret-tool")
                .args([
                    "store",
                    "--label",
                    &label,
                    "--",
                    "service",
                    KEYRING_SERVICE,
                    "account",
                    account,
                ])
                .stdin(Stdio::piped())
                .spawn()
                .map_err(|e| AppError::Keyring(format!("secret-tool non disponibile: {e}")))?;
            if let Some(mut stdin) = child.stdin.take() {
                stdin
                    .write_all(secret.as_bytes())
                    .map_err(|e| AppError::Keyring(e.to_string()))?;
            }
            let status = child.wait().map_err(|e| AppError::Keyring(e.to_string()))?;
            if !status.success() {
                return Err(AppError::Keyring(
                    "salvataggio nel keyring OS non riuscito".into(),
                ));
            }
            Ok(())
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
            let _ = Command::new("secret-tool")
                .args(["clear", "--", "service", KEYRING_SERVICE, "account", account])
                .status();
            Ok(())
        }
    }
}

fn spawn_reaper(mut child: std::process::Child) {
    let _ = std::thread::Builder::new()
        .name("roomie-child-reaper".into())
        .spawn(move || {
            let _ = child.wait();
        });
}

/// Apre un URL già validato (`http`, `https`, `mailto`) nel browser/handler predefinito Linux.
pub(crate) fn open_external_url(url: &str) -> AppResult<()> {
    let child = Command::new("xdg-open")
        .arg(url)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| AppError::Platform(format!("impossibile aprire l'URL con xdg-open: {e}")))?;
    spawn_reaper(child);
    Ok(())
}

/// Apre un file o una cartella locale già validati con il gestore predefinito Linux.
pub(crate) fn open_local_path(path: &Path) -> AppResult<()> {
    let child = Command::new("xdg-open")
        .arg(path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| AppError::Platform(format!("impossibile aprire il file con xdg-open: {e}")))?;
    spawn_reaper(child);
    Ok(())
}

/// Avvio terminale o IDE esterno su Linux.
pub struct LinuxLauncher;

impl TerminalLauncher for LinuxLauncher {
    fn open_terminal_with_command(
        &self,
        terminal_cmd: Option<&str>,
        cwd: &Path,
        command: &str,
    ) -> AppResult<()> {
        let cwd_str = cwd.to_string_lossy();
        if let Some(custom) = terminal_cmd.map(str::trim).filter(|s| !s.is_empty()) {
            let child = Command::new(custom)
                .current_dir(cwd)
                .args(["-e", "sh", "-lc", command])
                .spawn()
                .map_err(|e| AppError::Handoff(format!("avvio terminale '{custom}' fallito: {e}")))?;
            spawn_reaper(child);
            return Ok(());
        }

        let candidates: &[(&str, Vec<String>)] = &[
            (
                "konsole",
                vec![
                    "--workdir".into(),
                    cwd_str.to_string(),
                    "-e".into(),
                    "sh".into(),
                    "-lc".into(),
                    command.into(),
                ],
            ),
            (
                "kitty",
                vec![
                    "--directory".into(),
                    cwd_str.to_string(),
                    "sh".into(),
                    "-lc".into(),
                    command.into(),
                ],
            ),
            (
                "alacritty",
                vec![
                    "--working-directory".into(),
                    cwd_str.to_string(),
                    "-e".into(),
                    "sh".into(),
                    "-lc".into(),
                    command.into(),
                ],
            ),
            (
                "x-terminal-emulator",
                vec!["-e".into(), "sh".into(), "-lc".into(), command.into()],
            ),
        ];

        for (bin, args) in candidates {
            if let Ok(child) = Command::new(bin)
                .current_dir(cwd)
                .args(args)
                .spawn()
            {
                spawn_reaper(child);
                return Ok(());
            }
        }

        Err(AppError::Handoff(
            "nessun terminale compatibile trovato (configurare terminalCommand nelle impostazioni)"
                .into(),
        ))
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
        cmd.arg(cwd);
        if let Some(target_file) = file {
            if let Some(l) = line {
                cmd.arg("--goto").arg(format!("{}:{l}", target_file.display()));
            } else {
                cmd.arg(target_file);
            }
        }
        let child = cmd
            .spawn()
            .map_err(|e| AppError::Handoff(format!("avvio IDE '{bin}' fallito: {e}")))?;
        spawn_reaper(child);
        Ok(())
    }
}

/// Rimuove automaticamente il file temporaneo dello screenshot quando esce dallo scope.
struct TempScreenshotFile(PathBuf);

impl Drop for TempScreenshotFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

pub struct LinuxScreenshot;

impl LinuxScreenshot {
    fn capture_via_temp_file(&self, candidates: &[(&str, Vec<String>)]) -> AppResult<String> {
        use base64::Engine;

        let path = private_runtime_dir().join(format!("roomie-shot-{}.png", uuid::Uuid::new_v4()));
        let _cleanup = TempScreenshotFile(path.clone());
        let path_str = path.to_string_lossy().into_owned();

        let mut last_err = String::new();
        for (bin, args) in candidates {
            let _ = std::fs::remove_file(&path);
            let expanded: Vec<String> = args
                .iter()
                .map(|a| a.replace("{FILE}", &path_str))
                .collect();
            match Command::new(bin).args(&expanded).status() {
                Ok(status) if status.success() && path.exists() => {
                    let bytes = std::fs::read(&path).map_err(|e| {
                        AppError::Platform(format!("lettura screenshot fallita: {e}"))
                    })?;
                    if bytes.is_empty() {
                        last_err = format!("'{bin}' ha generato uno screenshot vuoto");
                        continue;
                    }
                    return Ok(base64::engine::general_purpose::STANDARD.encode(bytes));
                }
                Ok(status) => {
                    last_err = format!("'{bin}' terminato con stato {status}");
                }
                Err(err) => {
                    last_err = format!("'{bin}' non disponibile: {err}");
                }
            }
        }

        Err(AppError::Platform(format!(
            "nessuno strumento di cattura schermo compatibile trovato ({last_err})"
        )))
    }
}

impl ScreenshotBackend for LinuxScreenshot {
    fn capture_region_png_base64(&self) -> AppResult<String> {
        use base64::Engine;

        // Su compositor wlroots (Sway, Hyprland, ecc.) `slurp` + `grim` catturano la regione in stdout.
        if let Ok(slurp_out) = Command::new("slurp").output() {
            if slurp_out.status.success() {
                let geometry = String::from_utf8_lossy(&slurp_out.stdout).trim().to_string();
                if !geometry.is_empty() {
                    if let Ok(grim_out) = Command::new("grim").args(["-g", &geometry, "-"]).output()
                    {
                        if grim_out.status.success() && !grim_out.stdout.is_empty() {
                            return Ok(
                                base64::engine::general_purpose::STANDARD.encode(grim_out.stdout)
                            );
                        }
                    }
                }
            }
        }

        self.capture_via_temp_file(&[
            (
                "spectacle",
                vec![
                    "-b".into(),
                    "-n".into(),
                    "-r".into(),
                    "-o".into(),
                    "{FILE}".into(),
                ],
            ),
            (
                "gnome-screenshot",
                vec!["-a".into(), "-f".into(), "{FILE}".into()],
            ),
            ("scrot", vec!["-s".into(), "{FILE}".into()]),
        ])
    }

    fn capture_screen_png_base64(&self) -> AppResult<String> {
        use base64::Engine;

        // Su compositor wlroots (Sway, Hyprland, ecc.) `grim -` scrive PNG direttamente su stdout.
        if let Ok(out) = Command::new("grim").arg("-").output() {
            if out.status.success() && !out.stdout.is_empty() {
                return Ok(base64::engine::general_purpose::STANDARD.encode(out.stdout));
            }
        }

        self.capture_via_temp_file(&[
            (
                "spectacle",
                vec![
                    "-b".into(),
                    "-n".into(),
                    "-f".into(),
                    "-o".into(),
                    "{FILE}".into(),
                ],
            ),
            ("gnome-screenshot", vec!["-f".into(), "{FILE}".into()]),
            ("scrot", vec!["{FILE}".into()]),
            (
                "import",
                vec!["-window".into(), "root".into(), "{FILE}".into()],
            ),
        ])
    }
}

fn xdg_autostart_desktop_path() -> AppResult<PathBuf> {
    let config_home = if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
        let p = PathBuf::from(xdg);
        if p.is_absolute() {
            p
        } else {
            PathBuf::from(std::env::var_os("HOME").ok_or_else(|| {
                AppError::Platform("variabile HOME non impostata per autostart".into())
            })?)
            .join(".config")
        }
    } else {
        PathBuf::from(std::env::var_os("HOME").ok_or_else(|| {
            AppError::Platform("variabile HOME non impostata per autostart".into())
        })?)
        .join(".config")
    };
    Ok(config_home.join("autostart").join("roomie.desktop"))
}

fn escape_desktop_exec_path(exe: &Path) -> String {
    let s = exe.to_string_lossy();
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        if ch == '%' {
            out.push_str("%%");
            continue;
        }
        if matches!(ch, '\\' | '"' | '`' | '$') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

fn render_xdg_autostart_desktop_entry(exe: &Path) -> String {
    let escaped = escape_desktop_exec_path(exe);
    format!(
        "[Desktop Entry]\nType=Application\nVersion=1.0\nName=roomie\nComment=Desktop AI Assistant Drawer\nExec=\"{escaped}\" --autostart\nTerminal=false\nCategories=Utility;\nX-GNOME-Autostart-enabled=true\n"
    )
}

/// Avvio automatico al login su Linux tramite XDG autostart (`~/.config/autostart/roomie.desktop`).
pub struct LinuxAutostart;

impl AutostartBackend for LinuxAutostart {
    fn is_enabled(&self) -> AppResult<bool> {
        let path = xdg_autostart_desktop_path()?;
        Ok(path.is_file())
    }

    fn set_enabled(&self, enabled: bool) -> AppResult<()> {
        let path = xdg_autostart_desktop_path()?;
        if !enabled {
            if path.exists() {
                std::fs::remove_file(&path)?;
            }
            return Ok(());
        }
        let exe = std::env::current_exe()
            .map_err(|e| AppError::Platform(format!("impossibile determinare il binario: {e}")))?;
        let content = render_xdg_autostart_desktop_entry(&exe);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let tmp = path.with_file_name(format!(".roomie.desktop.tmp.{}", uuid::Uuid::new_v4()));
        if let Err(err) = std::fs::write(&tmp, content) {
            let _ = std::fs::remove_file(&tmp);
            return Err(err.into());
        }
        if let Err(err) = std::fs::rename(&tmp, &path) {
            let _ = std::fs::remove_file(&tmp);
            return Err(err.into());
        }
        Ok(())
    }
}

struct HotkeyHandle {
    stop: Box<dyn FnOnce() + Send>,
    join: Option<std::thread::JoinHandle<()>>,
}

impl Drop for HotkeyHandle {
    fn drop(&mut self) {
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

fn try_register_portal_global_shortcut(
    parsed: &ParsedHotkey,
    on_trigger: Arc<dyn Fn() + Send + Sync>,
) -> AppResult<HotkeyHandle> {
    let trigger = format_xdg_shortcut_trigger(parsed);
    let (ready_tx, ready_rx) = std::sync::mpsc::sync_channel::<AppResult<gtk::glib::MainLoop>>(1);

    let join = std::thread::Builder::new()
        .name("roomie-portal-hotkey".into())
        .spawn(move || {
            let ctx = gtk::glib::MainContext::new();
            let main_loop = gtk::glib::MainLoop::new(Some(&ctx), false);
            let _ = ctx.with_thread_default(|| {
                let conn = match gtk::gio::bus_get_sync(
                    gtk::gio::BusType::Session,
                    gtk::gio::Cancellable::NONE,
                ) {
                    Ok(c) => c,
                    Err(e) => {
                        let _ = ready_tx.send(Err(AppError::Platform(format!(
                            "D-Bus sessione non disponibile per GlobalShortcuts: {e}"
                        ))));
                        return;
                    }
                };

                let req_token = format!("roomie_{}", uuid::Uuid::new_v4().simple());
                let sess_token = format!("roomie_s_{}", uuid::Uuid::new_v4().simple());
                let opts = gtk::glib::VariantDict::new(None);
                opts.insert("handle_token", req_token.as_str());
                opts.insert("session_handle_token", sess_token.as_str());
                let create_params = (opts.end(),).to_variant();

                let create_res = conn.call_sync(
                    Some("org.freedesktop.portal.Desktop"),
                    "/org/freedesktop/portal/desktop",
                    "org.freedesktop.portal.GlobalShortcuts",
                    "CreateSession",
                    Some(&create_params),
                    Some(gtk::glib::VariantTy::new("(o)").expect("valid variant signature")),
                    gtk::gio::DBusCallFlags::NONE,
                    2000,
                    gtk::gio::Cancellable::NONE,
                );
                let Ok(reply) = create_res else {
                    let _ = ready_tx.send(Err(AppError::Platform(
                        "portal GlobalShortcuts non disponibile".into(),
                    )));
                    return;
                };
                let Some((request_path,)) = reply.get::<(String,)>() else {
                    let _ = ready_tx.send(Err(AppError::Platform(
                        "risposta CreateSession GlobalShortcuts non valida".into(),
                    )));
                    return;
                };

                let session_handle_cell: std::rc::Rc<std::cell::RefCell<Option<String>>> =
                    std::rc::Rc::new(std::cell::RefCell::new(None));
                let resp_code_cell: std::rc::Rc<std::cell::RefCell<Option<u32>>> =
                    std::rc::Rc::new(std::cell::RefCell::new(None));
                let wait_loop = gtk::glib::MainLoop::new(Some(&ctx), false);
                let sh_clone = std::rc::Rc::clone(&session_handle_cell);
                let rc_clone = std::rc::Rc::clone(&resp_code_cell);
                let wl_clone = wait_loop.clone();

                let _resp_sub = conn.subscribe_to_signal(
                    Some("org.freedesktop.portal.Desktop"),
                    Some("org.freedesktop.portal.Request"),
                    Some("Response"),
                    Some(&request_path),
                    None,
                    gtk::gio::DBusSignalFlags::NONE,
                    move |sig| {
                        if let Some((code, results)) = sig.parameters.get::<(
                            u32,
                            std::collections::HashMap<String, gtk::glib::Variant>,
                        )>() {
                            *rc_clone.borrow_mut() = Some(code);
                            if let Some(val) = results.get("session_handle") {
                                if let Some(sh) = val.get::<String>() {
                                    *sh_clone.borrow_mut() = Some(sh);
                                }
                            }
                        }
                        wl_clone.quit();
                    },
                );

                let timeout_wl = wait_loop.clone();
                let timeout_src = gtk::glib::timeout_source_new(
                    std::time::Duration::from_secs(2),
                    None,
                    gtk::glib::Priority::DEFAULT,
                    move || {
                        timeout_wl.quit();
                        gtk::glib::ControlFlow::Break
                    },
                );
                timeout_src.attach(Some(&ctx));
                wait_loop.run();
                timeout_src.destroy();
                drop(_resp_sub);

                let resp_code = *resp_code_cell.borrow();
                let session_handle = session_handle_cell.borrow().clone();
                let (Some(0), Some(session_handle)) = (resp_code, session_handle) else {
                    let _ = ready_tx.send(Err(AppError::Platform(
                        "sessione portal GlobalShortcuts rifiutata o scaduta".into(),
                    )));
                    return;
                };

                let bind_token = format!("roomie_b_{}", uuid::Uuid::new_v4().simple());
                let bind_opts = gtk::glib::VariantDict::new(None);
                bind_opts.insert("handle_token", bind_token.as_str());

                let shortcut_props = gtk::glib::VariantDict::new(None);
                shortcut_props.insert("description", "Toggle roomie drawer");
                shortcut_props.insert("preferred_trigger", trigger.as_str());
                let shortcuts = vec![("toggle_drawer", shortcut_props.end())];
                let bind_params =
                    (session_handle.as_str(), shortcuts, "", bind_opts.end()).to_variant();

                if conn
                    .call_sync(
                        Some("org.freedesktop.portal.Desktop"),
                        "/org/freedesktop/portal/desktop",
                        "org.freedesktop.portal.GlobalShortcuts",
                        "BindShortcuts",
                        Some(&bind_params),
                        None,
                        gtk::gio::DBusCallFlags::NONE,
                        2000,
                        gtk::gio::Cancellable::NONE,
                    )
                    .is_err()
                {
                    let _ = conn.call_sync(
                        Some("org.freedesktop.portal.Desktop"),
                        &session_handle,
                        "org.freedesktop.portal.Session",
                        "Close",
                        None,
                        None,
                        gtk::gio::DBusCallFlags::NONE,
                        1000,
                        gtk::gio::Cancellable::NONE,
                    );
                    let _ = ready_tx.send(Err(AppError::Platform(
                        "BindShortcuts su portal GlobalShortcuts fallito".into(),
                    )));
                    return;
                }

                let session_for_sig = session_handle.clone();
                let trigger_cb = Arc::clone(&on_trigger);
                let _act_sub = conn.subscribe_to_signal(
                    Some("org.freedesktop.portal.Desktop"),
                    Some("org.freedesktop.portal.GlobalShortcuts"),
                    Some("Activated"),
                    Some("/org/freedesktop/portal/desktop"),
                    None,
                    gtk::gio::DBusSignalFlags::NONE,
                    move |sig| {
                        if let Some((sh, id, _ts, _opts)) = sig.parameters.get::<(
                            String,
                            String,
                            u64,
                            std::collections::HashMap<String, gtk::glib::Variant>,
                        )>() {
                            if sh == session_for_sig && id == "toggle_drawer" {
                                trigger_cb();
                            }
                        }
                    },
                );

                let _ = ready_tx.send(Ok(main_loop.clone()));
                main_loop.run();
                drop(_act_sub);

                let _ = conn.call_sync(
                    Some("org.freedesktop.portal.Desktop"),
                    &session_handle,
                    "org.freedesktop.portal.Session",
                    "Close",
                    None,
                    None,
                    gtk::gio::DBusCallFlags::NONE,
                    1000,
                    gtk::gio::Cancellable::NONE,
                );
            });
        })
        .map_err(|e| AppError::Platform(format!("impossibile avviare thread hotkey portal: {e}")))?;

    match ready_rx.recv_timeout(std::time::Duration::from_secs(4)) {
        Ok(Ok(main_loop)) => Ok(HotkeyHandle {
            stop: Box::new(move || {
                main_loop.quit();
            }),
            join: Some(join),
        }),
        Ok(Err(err)) => {
            let _ = join.join();
            Err(err)
        }
        Err(_) => {
            drop(join);
            Err(AppError::Platform(
                "timeout inizializzazione hotkey portal GlobalShortcuts".into(),
            ))
        }
    }
}

fn try_register_x11_global_hotkey(
    parsed: &ParsedHotkey,
    on_trigger: Arc<dyn Fn() + Send + Sync>,
) -> AppResult<HotkeyHandle> {
    if std::env::var_os("DISPLAY").is_none() {
        return Err(AppError::Platform(
            "DISPLAY non impostato per hotkey X11".into(),
        ));
    }

    type FnXOpenDisplay = unsafe extern "C" fn(*const libc::c_char) -> *mut c_void;
    type FnXCloseDisplay = unsafe extern "C" fn(*mut c_void) -> libc::c_int;
    type FnXDefaultRootWindow = unsafe extern "C" fn(*mut c_void) -> libc::c_ulong;
    type FnXStringToKeysym = unsafe extern "C" fn(*const libc::c_char) -> libc::c_ulong;
    type FnXKeysymToKeycode = unsafe extern "C" fn(*mut c_void, libc::c_ulong) -> libc::c_uchar;
    type FnXGrabKey = unsafe extern "C" fn(
        *mut c_void,
        libc::c_int,
        libc::c_uint,
        libc::c_ulong,
        libc::c_int,
        libc::c_int,
        libc::c_int,
    ) -> libc::c_int;
    type FnXUngrabKey =
        unsafe extern "C" fn(*mut c_void, libc::c_int, libc::c_uint, libc::c_ulong) -> libc::c_int;
    type FnXSync = unsafe extern "C" fn(*mut c_void, libc::c_int) -> libc::c_int;
    type FnXConnectionNumber = unsafe extern "C" fn(*mut c_void) -> libc::c_int;
    type FnXPending = unsafe extern "C" fn(*mut c_void) -> libc::c_int;
    type FnXNextEvent = unsafe extern "C" fn(*mut c_void, *mut XEventBuf) -> libc::c_int;
    type XErrorHandler = unsafe extern "C" fn(*mut c_void, *mut c_void) -> libc::c_int;
    type FnXSetErrorHandler = unsafe extern "C" fn(Option<XErrorHandler>) -> Option<XErrorHandler>;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct XKeyEvent {
        ev_type: libc::c_int,
        serial: libc::c_ulong,
        send_event: libc::c_int,
        display: *mut c_void,
        window: libc::c_ulong,
        root: libc::c_ulong,
        subwindow: libc::c_ulong,
        time: libc::c_ulong,
        x: libc::c_int,
        y: libc::c_int,
        x_root: libc::c_int,
        y_root: libc::c_int,
        state: libc::c_uint,
        keycode: libc::c_uint,
        same_screen: libc::c_int,
    }

    #[repr(C)]
    union XEventBuf {
        key: XKeyEvent,
        pad: [libc::c_long; 24],
    }

    static X11_GRAB_ERROR: AtomicBool = AtomicBool::new(false);
    unsafe extern "C" fn ignore_x11_grab_error(_dpy: *mut c_void, _err: *mut c_void) -> libc::c_int {
        X11_GRAB_ERROR.store(true, Ordering::Release);
        0
    }

    let keysym_name = x11_keysym_name(&parsed.key);
    let mut base_mods: libc::c_uint = 0;
    if parsed.shift {
        base_mods |= 1; // ShiftMask
    }
    if parsed.ctrl {
        base_mods |= 4; // ControlMask
    }
    if parsed.alt {
        base_mods |= 8; // Mod1Mask
    }
    if parsed.super_key {
        base_mods |= 64; // Mod4Mask
    }

    let mut pipe_fds = [0 as libc::c_int; 2];
    if unsafe { libc::pipe(pipe_fds.as_mut_ptr()) } != 0 {
        return Err(AppError::Platform(
            "impossibile creare pipe wakeup per hotkey X11".into(),
        ));
    }
    let read_fd = pipe_fds[0];
    let write_fd = pipe_fds[1];

    let (ready_tx, ready_rx) = std::sync::mpsc::sync_channel::<AppResult<()>>(1);
    let join = std::thread::Builder::new()
        .name("roomie-x11-hotkey".into())
        .spawn(move || unsafe {
            let handle = libc::dlopen(c"libX11.so.6".as_ptr(), libc::RTLD_LAZY | libc::RTLD_LOCAL);
            if handle.is_null() {
                let _ = ready_tx.send(Err(AppError::Platform(
                    "libX11.so.6 non disponibile per hotkey globale".into(),
                )));
                libc::close(read_fd);
                return;
            }
            let (
                Some(x_open_display),
                Some(x_close_display),
                Some(x_default_root_window),
                Some(x_string_to_keysym),
                Some(x_keysym_to_keycode),
                Some(x_grab_key),
                Some(x_ungrab_key),
                Some(x_sync),
                Some(x_conn_num),
                Some(x_pending),
                Some(x_next_event),
                x_set_error_handler,
            ) = (
                load_sym::<FnXOpenDisplay>(handle, b"XOpenDisplay\0"),
                load_sym::<FnXCloseDisplay>(handle, b"XCloseDisplay\0"),
                load_sym::<FnXDefaultRootWindow>(handle, b"XDefaultRootWindow\0"),
                load_sym::<FnXStringToKeysym>(handle, b"XStringToKeysym\0"),
                load_sym::<FnXKeysymToKeycode>(handle, b"XKeysymToKeycode\0"),
                load_sym::<FnXGrabKey>(handle, b"XGrabKey\0"),
                load_sym::<FnXUngrabKey>(handle, b"XUngrabKey\0"),
                load_sym::<FnXSync>(handle, b"XSync\0"),
                load_sym::<FnXConnectionNumber>(handle, b"XConnectionNumber\0"),
                load_sym::<FnXPending>(handle, b"XPending\0"),
                load_sym::<FnXNextEvent>(handle, b"XNextEvent\0"),
                load_sym::<FnXSetErrorHandler>(handle, b"XSetErrorHandler\0"),
            )
            else {
                let _ = ready_tx.send(Err(AppError::Platform(
                    "simboli X11 mancanti per hotkey globale".into(),
                )));
                libc::close(read_fd);
                return;
            };

            let dpy = x_open_display(std::ptr::null());
            if dpy.is_null() {
                let _ = ready_tx.send(Err(AppError::Platform(
                    "impossibile aprire display X11".into(),
                )));
                libc::close(read_fd);
                return;
            }

            let Ok(c_sym) = std::ffi::CString::new(keysym_name) else {
                x_close_display(dpy);
                let _ = ready_tx.send(Err(AppError::Validation("keysym X11 non valido".into())));
                libc::close(read_fd);
                return;
            };
            let keysym = x_string_to_keysym(c_sym.as_ptr());
            let keycode = x_keysym_to_keycode(dpy, keysym);
            if keysym == 0 || keycode == 0 {
                x_close_display(dpy);
                let _ = ready_tx.send(Err(AppError::Validation(
                    "impossibile mappare il tasto X11 per la hotkey".into(),
                )));
                libc::close(read_fd);
                return;
            }

            let root = x_default_root_window(dpy);
            let lock_masks: [libc::c_uint; 4] = [0, 2, 16, 18]; // none, CapsLock, NumLock, both
            X11_GRAB_ERROR.store(false, Ordering::Release);
            let prev_handler = x_set_error_handler.map(|f| f(Some(ignore_x11_grab_error)));
            for extra in lock_masks {
                x_grab_key(dpy, libc::c_int::from(keycode), base_mods | extra, root, 0, 1, 1);
            }
            x_sync(dpy, 0);
            if let (Some(f), Some(prev)) = (x_set_error_handler, prev_handler) {
                f(prev);
            }
            if X11_GRAB_ERROR.load(Ordering::Acquire) {
                for extra in lock_masks {
                    x_ungrab_key(dpy, libc::c_int::from(keycode), base_mods | extra, root);
                }
                x_sync(dpy, 0);
                x_close_display(dpy);
                libc::close(read_fd);
                let _ = ready_tx.send(Err(AppError::Platform(
                    "hotkey X11 già registrata da un'altra applicazione".into(),
                )));
                return;
            }
            let _ = ready_tx.send(Ok(()));

            let x11_fd = x_conn_num(dpy);
            let mut pfds = [
                libc::pollfd {
                    fd: x11_fd,
                    events: libc::POLLIN,
                    revents: 0,
                },
                libc::pollfd {
                    fd: read_fd,
                    events: libc::POLLIN,
                    revents: 0,
                },
            ];
            let mut ev_buf = XEventBuf { pad: [0; 24] };
            loop {
                pfds[0].revents = 0;
                pfds[1].revents = 0;
                if libc::poll(pfds.as_mut_ptr(), 2, -1) < 0 {
                    continue;
                }
                if (pfds[1].revents & (libc::POLLIN | libc::POLLHUP | libc::POLLERR)) != 0 {
                    break;
                }
                if (pfds[0].revents & (libc::POLLHUP | libc::POLLERR)) != 0 {
                    break;
                }
                while x_pending(dpy) > 0 {
                    x_next_event(dpy, &mut ev_buf);
                    let key_ev = ev_buf.key;
                    // KeyPress == 2
                    if key_ev.ev_type == 2 && key_ev.keycode == libc::c_uint::from(keycode) {
                        let masked = key_ev.state & !18;
                        if masked == base_mods {
                            on_trigger();
                        }
                    }
                }
            }

            for extra in lock_masks {
                x_ungrab_key(dpy, libc::c_int::from(keycode), base_mods | extra, root);
            }
            x_sync(dpy, 0);
            x_close_display(dpy);
            libc::close(read_fd);
        })
        .map_err(|e| AppError::Platform(format!("impossibile avviare thread hotkey X11: {e}")))?;

    match ready_rx.recv_timeout(std::time::Duration::from_secs(2)) {
        Ok(Ok(())) => Ok(HotkeyHandle {
            stop: Box::new(move || unsafe {
                let b: u8 = 1;
                let _ = libc::write(write_fd, (&b as *const u8).cast(), 1);
                libc::close(write_fd);
            }),
            join: Some(join),
        }),
        Ok(Err(err)) => {
            unsafe {
                libc::close(write_fd);
            }
            let _ = join.join();
            Err(err)
        }
        Err(_) => {
            unsafe {
                let b: u8 = 1;
                let _ = libc::write(write_fd, (&b as *const u8).cast(), 1);
                libc::close(write_fd);
            }
            drop(join);
            Err(AppError::Platform(
                "timeout registrazione hotkey X11".into(),
            ))
        }
    }
}

/// Scorciatoia globale di sistema su Linux (XDG GlobalShortcuts portal su Wayland, fallback X11).
#[derive(Default)]
pub struct LinuxGlobalHotkey {
    active: Mutex<Option<HotkeyHandle>>,
}

impl GlobalHotkeyBackend for LinuxGlobalHotkey {
    fn register_hotkey(
        &self,
        spec: &str,
        on_trigger: Arc<dyn Fn() + Send + Sync>,
    ) -> AppResult<String> {
        let parsed = parse_hotkey_spec(spec)?;
        self.unregister();

        let is_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
        let handle = if is_wayland {
            match try_register_portal_global_shortcut(&parsed, Arc::clone(&on_trigger)) {
                Ok(h) => h,
                Err(portal_err) => {
                    if std::env::var_os("DISPLAY").is_some() {
                        try_register_x11_global_hotkey(&parsed, on_trigger)?
                    } else {
                        return Err(portal_err);
                    }
                }
            }
        } else {
            try_register_x11_global_hotkey(&parsed, on_trigger)?
        };

        if let Ok(mut guard) = self.active.lock() {
            *guard = Some(handle);
        }
        Ok(spec.trim().to_string())
    }

    fn unregister(&self) {
        let handle = self.active.lock().ok().and_then(|mut g| g.take());
        if let Some(mut h) = handle {
            let stop = std::mem::replace(&mut h.stop, Box::new(|| {}));
            stop();
            if let Some(join) = h.join.take() {
                let _ = join.join();
            }
        }
    }
}

impl Drop for LinuxGlobalHotkey {
    fn drop(&mut self) {
        self.unregister();
    }
}

struct ActiveLinuxRecording {
    child: std::process::Child,
    wav_path: PathBuf,
}

/// Registrazione audio PCM 16 kHz mono WAV su Linux (PipeWire -> PulseAudio -> ALSA -> ffmpeg).
#[derive(Default)]
pub struct LinuxAudioRecorder {
    active: Mutex<Option<ActiveLinuxRecording>>,
}

impl AudioRecorderBackend for LinuxAudioRecorder {
    fn start_recording(&self) -> AppResult<()> {
        use std::process::Stdio;

        let mut guard = self
            .active
            .lock()
            .map_err(|_| AppError::Stt("mutex registratore audio corrotto".into()))?;
        if guard.is_some() {
            return Err(AppError::Stt("registrazione già in corso".into()));
        }

        let wav_path = private_runtime_dir().join(format!("roomie-ptt-{}.wav", uuid::Uuid::new_v4()));
        let wav_str = wav_path.to_string_lossy().into_owned();
        let candidates: Vec<(&str, Vec<String>)> = vec![
            (
                "pw-record",
                vec![
                    "--format=s16".into(),
                    "--rate=16000".into(),
                    "--channels=1".into(),
                    wav_str.clone(),
                ],
            ),
            (
                "parecord",
                vec![
                    "--file-format=wav".into(),
                    "--format=s16le".into(),
                    "--rate=16000".into(),
                    "--channels=1".into(),
                    wav_str.clone(),
                ],
            ),
            (
                "arecord",
                vec![
                    "-q".into(),
                    "-f".into(),
                    "S16_LE".into(),
                    "-r".into(),
                    "16000".into(),
                    "-c".into(),
                    "1".into(),
                    "-t".into(),
                    "wav".into(),
                    wav_str.clone(),
                ],
            ),
            (
                "ffmpeg",
                vec![
                    "-nostdin".into(),
                    "-loglevel".into(),
                    "error".into(),
                    "-f".into(),
                    "pulse".into(),
                    "-i".into(),
                    "default".into(),
                    "-ar".into(),
                    "16000".into(),
                    "-ac".into(),
                    "1".into(),
                    "-y".into(),
                    wav_str,
                ],
            ),
        ];

        for (bin, args) in candidates {
            if let Ok(child) = Command::new(bin)
                .args(args)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                *guard = Some(ActiveLinuxRecording { child, wav_path });
                return Ok(());
            }
        }

        let _ = std::fs::remove_file(&wav_path);
        Err(AppError::Stt(
            "nessun registratore audio disponibile (installare pw-record, parecord, arecord o ffmpeg)"
                .into(),
        ))
    }

    fn stop_recording(&self) -> AppResult<Vec<u8>> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| AppError::Stt("mutex registratore audio corrotto".into()))?
            .take()
            .ok_or_else(|| AppError::Stt("nessuna registrazione attiva".into()))?;
        let _cleanup = TempScreenshotFile(active.wav_path.clone());

        // SIGINT consente a pw-record/parecord/arecord/ffmpeg di chiudere correttamente l'header WAV.
        unsafe {
            libc::kill(active.child.id() as libc::pid_t, libc::SIGINT);
        }
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        while std::time::Instant::now() < deadline {
            match active.child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) => std::thread::sleep(std::time::Duration::from_millis(25)),
                Err(_) => break,
            }
        }
        if matches!(active.child.try_wait(), Ok(None)) {
            let _ = active.child.kill();
            let _ = active.child.wait();
        }

        let bytes = std::fs::read(&active.wav_path).map_err(|e| {
            AppError::Stt(format!("lettura file audio registrato fallita: {e}"))
        })?;
        if bytes.is_empty() {
            return Err(AppError::Stt("registrazione audio vuota".into()));
        }
        Ok(bytes)
    }

    fn cancel_recording(&self) {
        let active = self.active.lock().ok().and_then(|mut g| g.take());
        if let Some(mut rec) = active {
            let _ = rec.child.kill();
            let _ = rec.child.wait();
            let _ = std::fs::remove_file(rec.wav_path);
        }
    }
}

pub struct LinuxFolderPicker;

fn parse_directory_picker_output(stdout: &[u8]) -> Option<PathBuf> {
    let raw = String::from_utf8_lossy(stdout).trim().to_string();
    if raw.is_empty() {
        None
    } else {
        Some(PathBuf::from(raw))
    }
}

impl FolderPickerBackend for LinuxFolderPicker {
    fn pick_directory(
        &self,
        initial_dir: Option<&Path>,
        title: Option<&str>,
    ) -> AppResult<Option<PathBuf>> {
        // 1. Preferisci kdialog su KDE Plasma / desktop Qt.
        let mut kdialog = Command::new("kdialog");
        kdialog.arg("--getexistingdirectory");
        if let Some(dir) = initial_dir.filter(|p| p.is_dir()) {
            kdialog.arg(dir);
        }
        if let Some(title) = title.filter(|s| !s.trim().is_empty()) {
            kdialog.arg("--title").arg(title.trim());
        }
        match kdialog.output() {
            Ok(out) => {
                if out.status.success() {
                    return Ok(parse_directory_picker_output(&out.stdout));
                }
                if out.status.code() == Some(1) {
                    return Ok(None);
                }
                // Errore inatteso: prova il fallback zenity.
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => {
                return Err(AppError::Platform(format!(
                    "impossibile avviare kdialog: {err}"
                )));
            }
        }

        // 2. Fallback zenity per GNOME / GTK.
        let mut zenity = Command::new("zenity");
        zenity.arg("--file-selection").arg("--directory");
        if let Some(dir) = initial_dir.filter(|p| p.is_dir()) {
            let mut value = dir.to_string_lossy().into_owned();
            if !value.ends_with('/') {
                value.push('/');
            }
            zenity.arg(format!("--filename={value}"));
        }
        if let Some(title) = title.filter(|s| !s.trim().is_empty()) {
            zenity.arg(format!("--title={}", title.trim()));
        }
        match zenity.output() {
            Ok(out) => {
                if out.status.success() {
                    Ok(parse_directory_picker_output(&out.stdout))
                } else if out.status.code() == Some(1) {
                    Ok(None)
                } else {
                    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    Err(AppError::Platform(if stderr.is_empty() {
                        "selettore cartelle terminato con errore".into()
                    } else {
                        format!("selettore cartelle fallito: {stderr}")
                    }))
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Err(AppError::Platform(
                "nessun selettore cartelle nativo trovato (installa kdialog o zenity)".into(),
            )),
            Err(err) => Err(AppError::Platform(format!(
                "impossibile avviare zenity: {err}"
            ))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn render_kwin_fullscreen_script_validates_unique_bus_name() {
        let rendered = render_kwin_fullscreen_script(":1.42").expect("valid bus name");
        assert!(rendered.contains("var DBUS_DEST = \":1.42\";"));
        assert!(!rendered.contains("__ROOMIE_DBUS_DEST__"));
        assert!(render_kwin_fullscreen_script("").is_none());
        assert!(render_kwin_fullscreen_script("org.kde.KWin").is_none());
        assert!(render_kwin_fullscreen_script(":1.42\"; alert(1); //").is_none());
    }

    #[test]
    fn render_xdg_autostart_desktop_entry_escapes_exec_path() {
        let entry = render_xdg_autostart_desktop_entry(Path::new("/opt/my \"roomie\"/roomie"));
        assert!(entry.contains("[Desktop Entry]"));
        assert!(entry.contains("Exec=\"/opt/my \\\"roomie\\\"/roomie\" --autostart"));
        assert!(entry.contains("X-GNOME-Autostart-enabled=true"));
    }

    #[test]
    fn parse_hyprland_fullscreen_handles_bool_int_and_roomie() {
        assert!(!parse_hyprland_fullscreen("{}"));
        assert!(!parse_hyprland_fullscreen("not json"));
        assert!(parse_hyprland_fullscreen(
            r#"{"class":"mpv","fullscreen":true}"#
        ));
        assert!(parse_hyprland_fullscreen(
            r#"{"class":"steam_app_123","fullscreen":2}"#
        ));
        assert!(parse_hyprland_fullscreen(
            r#"{"class":"firefox","fullscreen":0,"fullscreenClient":1}"#
        ));
        assert!(!parse_hyprland_fullscreen(
            r#"{"class":"firefox","fullscreen":0,"fullscreenClient":0}"#
        ));
        assert!(!parse_hyprland_fullscreen(
            r#"{"class":"roomie","fullscreen":1}"#
        ));
        assert!(!parse_hyprland_fullscreen(
            r#"{"initialClass":"app.roomie.desktop","fullscreen":true}"#
        ));
    }

    #[test]
    fn parse_sway_tree_fullscreen_finds_nested_focused_node() {
        let fs_tree = r#"{
            "nodes": [{
                "focused": false,
                "nodes": [],
                "floating_nodes": [{
                    "focused": true,
                    "app_id": "mpv",
                    "fullscreen_mode": 1,
                    "nodes": [],
                    "floating_nodes": []
                }]
            }]
        }"#;
        assert!(parse_sway_tree_fullscreen(fs_tree));

        let non_fs_tree = r#"{
            "nodes": [{
                "focused": true,
                "app_id": "firefox",
                "fullscreen_mode": 0
            }]
        }"#;
        assert!(!parse_sway_tree_fullscreen(non_fs_tree));

        let roomie_fs_tree = r#"{
            "nodes": [{
                "focused": true,
                "window_properties": { "class": "roomie" },
                "fullscreen_mode": 1
            }]
        }"#;
        assert!(!parse_sway_tree_fullscreen(roomie_fs_tree));
    }

    #[test]
    fn parse_xprop_outputs_extracts_id_and_fullscreen_state() {
        assert_eq!(
            parse_xprop_active_window_id("_NET_ACTIVE_WINDOW(WINDOW): window id # 0x2a00004"),
            Some("0x2a00004".to_string())
        );
        assert_eq!(
            parse_xprop_active_window_id("_NET_ACTIVE_WINDOW(WINDOW): window id # 0x0"),
            None
        );
        assert!(parse_xprop_window_fullscreen(
            "WM_CLASS(STRING) = \"mpv\", \"mpv\"\n_NET_WM_STATE(ATOM) = _NET_WM_STATE_FULLSCREEN"
        ));
        assert!(!parse_xprop_window_fullscreen(
            "WM_CLASS(STRING) = \"firefox\", \"firefox\"\n_NET_WM_STATE(ATOM) = _NET_WM_STATE_MAXIMIZED_VERT"
        ));
        assert!(!parse_xprop_window_fullscreen(
            "WM_CLASS(STRING) = \"roomie\", \"roomie\"\n_NET_WM_STATE(ATOM) = _NET_WM_STATE_FULLSCREEN"
        ));
    }

    #[test]
    fn parse_directory_picker_output_trims_and_handles_empty() {
        assert_eq!(parse_directory_picker_output(b""), None);
        assert_eq!(parse_directory_picker_output(b"   \n"), None);
        assert_eq!(
            parse_directory_picker_output(b"/home/user/project\n"),
            Some(PathBuf::from("/home/user/project"))
        );
    }

    #[test]
    fn fullscreen_lowering_and_kwin_titles_behave_consistently() {
        assert!(!should_lower_overlay(true, false, false));
        assert!(!should_lower_overlay(true, true, false));
        assert!(should_lower_overlay(true, false, true));
        assert!(!should_lower_overlay(false, false, false));
        assert!(should_lower_overlay(false, true, false));
        assert!(should_lower_overlay(false, false, true));
        assert!(should_lower_overlay(false, true, true));

        assert_eq!(kwin_window_title(true, false), "roomie");
        assert_eq!(kwin_window_title(true, true), YIELD_WINDOW_TITLE);
        assert_eq!(kwin_window_title(false, false), COLLAPSED_WINDOW_TITLE);
        assert_eq!(
            kwin_window_title(false, true),
            COLLAPSED_YIELD_WINDOW_TITLE
        );
        assert!(KWIN_ANCHOR_SCRIPT_JS.contains("roomie [collapsed][yield]"));
        assert!(KWIN_FULLSCREEN_SCRIPT_TEMPLATE.contains("roomie [yield]"));
        assert!(KWIN_FULLSCREEN_SCRIPT_TEMPLATE.contains("roomie [collapsed][yield]"));
    }

    #[test]
    fn single_instance_linux_primary_secondary_and_token_forwarding() {
        use std::os::unix::fs::DirBuilderExt;
        use std::sync::mpsc;
        use crate::platform::SingleInstanceAcquisition;

        let dir = std::env::temp_dir().join(format!(
            "rm-si-{}",
            &uuid::Uuid::new_v4().simple().to_string()[..12]
        ));
        std::fs::DirBuilder::new()
            .recursive(false)
            .mode(0o700)
            .create(&dir)
            .expect("create private temp dir");

        let guard = match acquire_single_instance_in_dir(&dir, true, None) {
            SingleInstanceAcquisition::Primary(g) => g,
            SingleInstanceAcquisition::Secondary => panic!("expected primary"),
        };

        let (tx, rx) = mpsc::channel();
        guard.set_activation_handler(Arc::new(move |tok| {
            let _ = tx.send(tok);
        }));

        // Seconda istanza con token: deve restituire Secondary e inoltrare il token.
        assert!(matches!(
            acquire_single_instance_in_dir(&dir, true, Some("xdg-tok-1".to_string())),
            SingleInstanceAcquisition::Secondary
        ));
        let received = rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .expect("receive activation token");
        assert_eq!(received, Some("xdg-tok-1".to_string()));

        // Seconda istanza con activate_existing = false: non deve notificare la primaria.
        assert!(matches!(
            acquire_single_instance_in_dir(&dir, false, Some("ignored-tok".to_string())),
            SingleInstanceAcquisition::Secondary
        ));
        assert!(rx
            .recv_timeout(std::time::Duration::from_millis(150))
            .is_err());

        // Dopo shutdown, una nuova istanza deve acquisire Primary.
        guard.shutdown();
        drop(guard);

        let guard2 = match acquire_single_instance_in_dir(&dir, true, None) {
            SingleInstanceAcquisition::Primary(g) => g,
            SingleInstanceAcquisition::Secondary => panic!("expected primary after shutdown"),
        };
        guard2.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn single_instance_linux_buffers_early_activation_and_replaces_stale_socket() {
        use std::os::unix::fs::DirBuilderExt;
        use std::sync::mpsc;
        use crate::platform::SingleInstanceAcquisition;

        let dir = std::env::temp_dir().join(format!(
            "rm-si2-{}",
            &uuid::Uuid::new_v4().simple().to_string()[..12]
        ));
        std::fs::DirBuilder::new()
            .recursive(false)
            .mode(0o700)
            .create(&dir)
            .expect("create private temp dir");

        // Simula socket stale rimasto su disco senza lock attivo.
        let sock_path = dir.join(SINGLE_INSTANCE_SOCK_FILE);
        let stale_listener =
            std::os::unix::net::UnixListener::bind(&sock_path).expect("bind stale socket");
        drop(stale_listener);
        assert!(sock_path.exists());

        let guard = match acquire_single_instance_in_dir(&dir, true, None) {
            SingleInstanceAcquisition::Primary(g) => g,
            SingleInstanceAcquisition::Secondary => panic!("expected primary over stale socket"),
        };

        // Attivazione inviata prima di set_activation_handler -> deve essere bufferizzata.
        assert!(matches!(
            acquire_single_instance_in_dir(&dir, true, Some("early-xdg".to_string())),
            SingleInstanceAcquisition::Secondary
        ));
        std::thread::sleep(std::time::Duration::from_millis(120));

        let (tx, rx) = mpsc::channel();
        guard.set_activation_handler(Arc::new(move |tok| {
            let _ = tx.send(tok);
        }));
        let received = rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .expect("receive buffered activation token");
        assert_eq!(received, Some("early-xdg".to_string()));

        guard.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }
}

