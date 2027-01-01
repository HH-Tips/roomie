# Roomie

**Language:** **English** · [Italiano](#italiano)

Resident desktop AI assistant exposed as a **top-edge collapsible drawer**, where multiple agentic harnesses and custom API models operate on your system via **ACP v1** (Agent Client Protocol).

![roomie main interface in dark theme](docs/screenshots/en/01-chat-overview.png)

---

<a id="english"></a>

## English

### Table of contents

- [Project status](#en-status)
- [Overview](#en-overview)
- [Feature screenshots](#en-screenshots)
- [Installation](#en-installation)
  - [Prebuilt packages (recommended)](#en-prebuilt)
    - [Debian / Ubuntu / Linux Mint / Pop!_OS](#en-install-deb)
    - [Fedora / RHEL-family](#en-install-rpm-fedora)
    - [openSUSE](#en-install-rpm-opensuse)
    - [Arch Linux / CachyOS / EndeavourOS / Manjaro](#en-install-arch)
    - [Portable Linux (`.tar.gz`)](#en-install-tarball)
    - [Windows 10/11](#en-install-windows)
    - [Verify checksums](#en-verify-checksums)
  - [Build from source](#en-build-source)
- [Usage](#en-usage)
- [v1 Harnesses (priority order)](#en-harnesses)
- [Repository structure](#en-structure)
- [Development, checks, and tests](#en-dev)
- [Security and privacy](#en-security)
- [Runtime paths](#en-paths)
- [Documentation](#en-docs)
- [License](#en-license)

<a id="en-status"></a>

> **Project status:**
> - **Rust / Tauri v2 backend (`src-tauri/`):** compilation and automated test suite verified on Linux. Full-duplex ACP v1 client over stdio with real-time event streaming (`roomie://acp-stream`), cross-harness session persistence and resume, `session/request_permission`, `fs/read_text_file`, `fs/write_text_file`, `configOptions` normalization, `OPENCODE_DB` + `OPENCODE_CONFIG_CONTENT` injection with `{env:VAR_NAME}`, atomic persistence of `config.toml` and SQLite FTS5 history in `roomie.db` (auto-migrating legacy `history.json`), native fullscreen suppression (KWin 6 D-Bus + Hyprland/Sway/X11; Win32 `SHQueryUserNotificationState` implemented for Windows), **system tray** (`ksni` / Windows tray), **global hotkey** (`GlobalShortcuts` portal / X11 / Win32), **autostart on login** (`--autostart`), **pre-prompt PTT STT** (local Whisper CLI or OpenAI-compatible API), OS keyring, basic local TCP discovery, and built-in MCP servers (`roomie-screen`, `roomie-skills`).
> - **React / TypeScript frontend (`src/`):** UI connected exclusively to the real Tauri backend, with **English (default) and Italian** localization, built-in **Bit** 2D pixel-art mascot plus custom **2D** mascot bundle support, rounded Roomie app icon set, GFM Markdown and sanitized HTML rendering, in-app context menu, Wayland-compatible in-page tooltips, composer push-to-talk dictation (`Alt+M` / hold-to-talk / click-toggle), full **MCP** and **Skills** management, and handoff modal.
> - **Pending verification:** end-to-end runtime verification on a Windows host (Windows compilation and NSIS/MSI packaging are verified in GitHub Actions CI; plus optional live desktop testing of Wayland portal shortcuts/tray/audio tools on Linux).
> - **Top-center anchoring on Linux Wayland:** the OS window is sized up to 70% of the monitor's logical width and centered at the top edge. On Wayland it dynamically loads `libgtk-layer-shell.so.0` if installed; otherwise on KDE Plasma 6 it activates an automatic fallback via a KWin 6 script (`qdbus6`, removed on shutdown).

<a id="en-overview"></a>

### Overview

`roomie` provides instant, non-intrusive access to coding agents and LLM models without leaving your current workflow:

- **Top-edge drawer:** collapses to a thin bar (4–6 px) with status indicators and a high-visibility badge in `Full-Auto` mode; opens on hover or by clicking the handle, auto-collapses with hysteresis (paused while `Pin` is active or during drag-and-drop, modals, dropdowns, context menu, or open history), resizable from **35% to 70%** of screen width (min `640 px`) and in height.
- **Multilingual UI:** supports **English (default)** and **Italian**, switchable at runtime under **Settings → General → Appearance → Language** and persisted in `config.toml` (also applied to OS notifications).
- **Two separate runtime paths on ACP v1:**
  - **Native external harnesses:** keep their own agentic loop, authentication, tools, and selectors (`opencode`, `agy`, `codex`, `claude_code`, `custom`).
  - **Remote Providers (via OpenCode):** OpenAI-compatible and Anthropic-compatible (`/v1` without `/messages`), persisted in `config.toml` with no plaintext secrets. On save, `/models` is queried automatically, available models are imported with search/toggles in Settings, and `opencode acp` is re-synced immediately. Basic TCP probing for local servers is also included.
- **Built-in MCP & Agent Skills:** local loopback MCP bridges protected by an ephemeral token (`roomie-screen` for opt-in per-chat screen capture excluding `roomie`, `roomie-skills` to list/read/create/update/delete `SKILL.md`, and `roomie-orchestrator` for instant-return plan handoff in cross-harness Orchestrator mode), plus user-defined `stdio` and `http` MCP servers.
- **Cross-harness Orchestrator mode (opt-in):** enable it under **Settings → Agents** to show an **Orchestrator** pill with a gear button alongside your harnesses. Pair any **Orchestrator** and **Executor** `(harness, model, reasoning effort)` (same or different harness) under the shared global permission profile (`Ask` / `Auto-Edit` / `Full-Auto`), switch between **`Plan`** (approve before executing) and **`Build`** (auto-execute), and let the orchestrator review and iterate automatically (up to `max_iterations`, default `5`).
- **Rich chat & handoff:** interactive 2D pixel-art mascot **Bit** (with cursor eye-tracking, blinking, and declarative emotion/state animations; custom 2D bundles supported) reacting to agent states and emotions, streaming text/reasoning/tool calls/unified diffs (with copy and Open in IDE on first hunk), retry/compaction status badges, GFM Markdown and sanitized HTML (tables, task lists, GitHub callouts, safe inline colors, code blocks with copy button), interactive `session/request_permission` banner, quote-reply from the context menu, attachments (`+`, drag-and-drop, `Ctrl+V` images, manual screen region capture on Linux and Windows, automatic `cwd` references), pre-submit image capability warning, pre-send secret guard (`[REDACTED]` / send anyway / cancel), prompt queue during active turns, `.gitignore`-aware `@path` autocomplete, dynamic slash commands (`/`) plus custom prompt snippets, favorite presets (`harness + model + reasoning`) and `Ctrl+Shift+P` Command Palette, `session/fork` and Markdown export, advanced sidebar history organization (Pin, Today/Yesterday/Last 7 days/Older, harness/`cwd` filters, unread & disconnected indicators with Reconnect/Resume), recent/pinned `cwd` quick switcher with Git branch/dirty badge, live custom ACP adapter management, optional idle adapter shutdown, `Harness Status` tray submenu, local server auto-discovery UI, configurable monospace font & hover open delay, guided `terminal-auth` login (with auto-reinitialize polling) & reversible OpenCode config fallback, OS notifications (`TaskCompleted`, `TaskFailed`, `AuthRequired`, `PermissionRequested`) with deep-links, persistent permission rules UI, read-only agentic smoke test for remote providers, compact turn telemetry, and clean handoff to terminal/IDE.

<a id="en-screenshots"></a>

### Feature screenshots

#### Animated demos

| Workspace sidebar, permissions & palette | Two-pane Settings & theme switching |
| --- | --- |
| ![Workspace sidebar and permissions demo](docs/screenshots/demo-chat-sidebar.gif) | ![Two-pane Settings demo](docs/screenshots/demo-settings.gif) |
| Toggle the unified sidebar (`Ctrl+B`), cycle `Ask` → `Auto-Edit` → `Full-Auto`, open the `cwd` switcher, launch the Command Palette (`Ctrl+Shift+P`), and filter history inline. | Navigate all 8 Settings sections along the vertical rail and switch live from Dark to Light theme with explicit **Apply**. |

| Cross-harness Orchestrator mode | Compact responsive drawer & top-edge handle |
| --- | --- |
| ![Cross-harness Orchestrator mode demo](docs/screenshots/demo-orchestrator.gif) | ![Compact drawer overlay and collapse demo](docs/screenshots/demo-compact-drawer.gif) |
| Switch to the **Orchestrator** pill, review a pending execution plan, configure the Orchestrator/Executor pair via the gear modal, and approve handoff to **Build**. | On narrow widths the sidebar opens as a slide-over overlay with scrim and collapses cleanly back to the top-edge handle. |

#### Main chat, light theme, and permission banner

| Dark theme — Overview | Light theme — `Auto-Edit` profile |
| --- | --- |
| ![Main chat dark theme](docs/screenshots/en/01-chat-overview.png) | ![Main chat light theme](docs/screenshots/en/02-chat-light-theme.png) |
| Open drawer with unified top bar, `WorkspaceSidebar` (Git branch badge, `Temp` chats, harness filters, `PINNED`/`TODAY`/`YESTERDAY`), `Bit` mascot, `[!TIP]` callout, GFM table, task list, code block with copy button, compact turn telemetry, and model/reasoning selectors. | Same flow in light theme (*Soft Alabaster*) with the `Auto-Edit` profile. |

| Permission request banner & quote reply | Unified sidebar & search |
| --- | --- |
| ![Permission request banner](docs/screenshots/en/03-permission-banner.png) | ![Unified workspace sidebar with search](docs/screenshots/en/04-history-drawer.png) |
| Interactive `session/request_permission` prompt (*Allow*, *Always allow*, *Deny*, *Always deny*), quoted reply to an earlier message, and `Needs approval` state on the `Bit` mascot. | Collapsible left sidebar with compact `Bit` status card, 2-column harness switcher with **Orchestrator** pill, clickable `cwd` quick switcher, inline FTS5 search (`Ctrl+K`), and `History`/`Temporary` tabs. |

#### Orchestrator mode, Command Palette, handoff & collapsed handle

| Orchestrator mode (`Plan` proposal card) | Command Palette (`Ctrl+Shift+P`) |
| --- | --- |
| ![Cross-harness Orchestrator Plan mode](docs/screenshots/en/12-orchestrator-mode.png) | ![Command Palette modal](docs/screenshots/en/13-command-palette.png) |
| Cross-harness planning card showing the target Executor, numbered steps, verification command, and interactive **Approve & Build** / **Reject** controls. | Quick keyboard launcher across actions, chats, temporary chats, folders, snippets, and skills. |

| Handoff modal (`Open in…`) | Collapsed handle (`Full-Auto`) |
| --- | --- |
| ![Handoff modal](docs/screenshots/en/05-handoff-modal.png) | ![Collapsed handle Full-Auto](docs/screenshots/en/06-collapsed-handle.png) |
| Session summary to open the project in your IDE or cleanly close ACP (`session/close`) and resume in a terminal with the dedicated `OPENCODE_DB`. | Thin bar anchored to the top edge while the drawer is closed, with a high-visibility color/glow matching the `Full-Auto` profile. |

#### Settings

| General | Agents (ACP v1 Harnesses & Orchestrator) |
| --- | --- |
| ![Settings General](docs/screenshots/en/07-settings-general.png) | ![Settings Agents](docs/screenshots/en/08-settings-harnesses.png) |
| Theme (`Dark` / `Light` / `System`), language (`English` / `Italiano`), monospace font, window mode, hover delay, auto-collapse, notifications, and dictation. | Cross-harness **Orchestrator** toggle and configuration card, harness priority order, isolated `OPENCODE_DB` path, per-harness enable/disable toggle, and **Test connection**. |

| API Models — Remote Providers | MCP (Roomie MCP & User MCP) |
| --- | --- |
| ![Settings Remote Providers](docs/screenshots/en/09-settings-providers.png) | ![Settings MCP](docs/screenshots/en/10-settings-mcp.png) |
| OpenAI/Anthropic-compatible providers with `Key saved`, **Test agentic**, local server discovery, expandable model list with search, context/vision badges, and toggles. | Built-in servers (`roomie-screen`, `roomie-skills`) and user MCP server configuration (`stdio` and `http`) persisted in `config.toml`. |

| Skills (`SKILL.md`) | Snippets (custom `/` commands) |
| --- | --- |
| ![Settings Skills](docs/screenshots/en/11-settings-skills.png) | ![Settings Snippets](docs/screenshots/en/14-settings-snippets.png) |
| Agent Skills list with `Default` badges for built-in `skill-creator`, `mcp-manager`, and `mascot-designer`, enable/disable toggles, confirmed deletion, and extra folder management. | Reusable prompt templates invoked via custom `/` commands or displayed as quick-start cards on new chats. |

| Permissions (advisory rules) | Mascot (2D pixel-art bundles) |
| --- | --- |
| ![Settings Permissions](docs/screenshots/en/15-settings-permissions.png) | ![Settings Mascot](docs/screenshots/en/16-settings-mascot.png) |
| Persistent *Allow always* / *Deny always* rules (including external write directory allowlists) with per-rule revoke and cooperative ACP v1 advisory notice. | Built-in **Bit** (`Default`) and custom 2D pixel-art mascot bundles (e.g. **Byte**) with live preview pills across all 14 emotions/states. |

<a id="en-installation"></a>

### Installation

<a id="en-prebuilt"></a>

#### Option A — Prebuilt packages (recommended)

Download the latest release assets from [GitHub Releases](https://github.com/HH-Tips/roomie/releases). On Linux, all packages link against your distribution's native `webkit2gtk-4.1` and `gtk3` libraries (instead of AppImage) for consistent Wayland/NVIDIA rendering.

<a id="en-install-deb"></a>

##### Debian / Ubuntu / Linux Mint / Pop!_OS

```bash
# Install
sudo apt install ./roomie_*_amd64.deb

# Uninstall
sudo apt remove roomie
```

<a id="en-install-rpm-fedora"></a>

##### Fedora / RHEL-family

```bash
# Install
sudo dnf install ./roomie-*.x86_64.rpm

# Uninstall
sudo dnf remove roomie
```

<a id="en-install-rpm-opensuse"></a>

##### openSUSE

```bash
# Install
sudo zypper install ./roomie-*.x86_64.rpm

# Uninstall
sudo zypper remove roomie
```

<a id="en-install-arch"></a>

##### Arch Linux / CachyOS / EndeavourOS / Manjaro

Download the attached **`PKGBUILD`** from the release into an empty folder, then run:

```bash
# Downloads the release tarball, verifies SHA256, installs dependencies and roomie-bin
makepkg -si

# Uninstall
sudo pacman -R roomie-bin
```

Optional packages:
- `gtk-layer-shell` — native Wayland top-edge anchoring on wlroots compositors (Hyprland, Sway)
- `libsecret` — Secret Service keyring backend

<a id="en-install-tarball"></a>

##### Portable Linux (`.tar.gz`, no `sudo` required for install)

1. Ensure the runtime libraries are installed on your system:
   - **Debian / Ubuntu:** `sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0 libdbus-1-3`
   - **Fedora:** `sudo dnf install webkit2gtk4.1 gtk3 dbus-libs`
   - **openSUSE:** `sudo zypper install libwebkit2gtk-4_1-0 gtk3 libdbus-1-3`
   - **Arch / CachyOS:** `sudo pacman -S --needed webkit2gtk-4.1 gtk3 dbus`
2. Extract and run the installer (places files under `~/.local/bin` and `~/.local/share`):
   ```bash
   tar -xzf roomie-*-linux-x86_64.tar.gz
   cd roomie-*-linux-x86_64
   ./install.sh

   # Uninstall (preserves ~/.config/roomie and ~/.local/share/roomie)
   ./uninstall.sh
   ```

<a id="en-install-windows"></a>

##### Windows 10/11

Download one of the Windows assets from [GitHub Releases](https://github.com/HH-Tips/roomie/releases):
- **NSIS installer (`roomie_*_x64-setup.exe`)** — standard user/system installer (recommended).
- **MSI package (`roomie_*_x64_en-US.msi`)** — Windows Installer package.
- **Portable executable (`roomie-*-windows-x64-portable.exe`)** — run directly without installation.

Requires [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) (preinstalled on Windows 11).

<a id="en-verify-checksums"></a>

##### Verify checksums (optional)

```bash
sha256sum -c --ignore-missing SHA256SUMS.txt
```

<a id="en-build-source"></a>

#### Option B — Build from source

##### 1. Common prerequisites

- **Node.js** (≥ 18) and `npm`
- **Rust** (`rustup`, `cargo`, `rustc` ≥ 1.77)
- **At least one ACP v1 harness** installed on your system (recommended: [OpenCode](https://opencode.ai/), also used as the automatic runtime for custom API models)

##### 2. System dependencies

###### Linux (Wayland / X11)

Libraries required by Tauri v2, WebKitGTK, and Secret Service keyring:

**Debian / Ubuntu:**

```bash
sudo apt update
sudo apt install -y build-essential curl pkg-config libssl-dev \
  libwebkit2gtk-4.1-dev libgtk-3-dev libsecret-1-dev libayatana-appindicator3-dev \
  libgtk-layer-shell0
```

**Fedora:**

```bash
sudo dnf install -y gcc pkg-config openssl-devel \
  webkit2gtk4.1-devel gtk3-devel libsecret-devel libayatana-appindicator-gtk3-devel \
  gtk-layer-shell
```

**openSUSE:**

```bash
sudo zypper install -y gcc pkg-config libopenssl-devel \
  webkit2gtk4.1-devel gtk3-devel libsecret-devel \
  libayatana-appindicator3-devel gtk-layer-shell-devel
```

**Arch Linux:**

```bash
sudo pacman -S --needed base-devel openssl webkit2gtk-4.1 gtk3 libsecret libayatana-appindicator gtk-layer-shell
```

> **Note (Linux Wayland):** On **KDE Plasma 6**, `roomie` uses the automatic KWin 6 script (`qdbus6`) for top-edge anchoring (skipping `gtk-layer-shell` to avoid anchoring conflicts on KWin 6.8.4 with `gtk-layer-shell` 0.10.1). On other Wayland compositors (e.g. Sway, Hyprland), `gtk-layer-shell` (`libgtk-layer-shell0`) enables native `zwlr_layer_shell_v1` top-edge anchoring when installed. Where top-edge anchoring is unavailable (e.g. GNOME/Mutter Wayland or without `gtk-layer-shell`/KWin scripting), `roomie` automatically opens as a **normal system-decorated window** (movable and resizable like any desktop window). On systems that support anchoring, you can also switch between **Anchored drawer** and **Native window** in **Settings → General → Drawer** (`window_mode` in `config.toml`).

###### Windows 10/11

- [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) (preinstalled on Windows 11)
- Visual Studio Build Tools with the **"Desktop development with C++"** workload
- Note: Windows compilation and installer packaging are verified in CI; overlay/capture runtime behavior has not yet been verified end-to-end on a Windows host.

##### 3. Clone and install dependencies

```bash
git clone https://github.com/HH-Tips/roomie.git
cd roomie
npm install
```

##### 4. Install one or more ACP v1 harnesses

`roomie` automatically detects binaries in `PATH` and common user directories (e.g. `~/.opencode/bin`, `~/.local/bin`):

- **OpenCode (recommended):** install `opencode` and verify `opencode acp` runs.
- **Antigravity CLI:** `agy acp --stdio` (sign in with `agy acp --login`).
- **Codex:** `codex-acp` (configurable).
- **Claude Code:** `claude-agent-acp` (`@agentclientprotocol/claude-agent-acp`).

##### 5. Run in development or build desktop bundle

```bash
# Start in development mode with real Tauri backend
npm run tauri dev

# Build production bundle (Tauri)
npm run tauri build

# Optional: build Rust backend with bundled SQLite, native keyring, and Tokio runtime
cargo build --manifest-path src-tauri/Cargo.toml --release --features full
```

> **Note:** running only `npm run dev` opens the Vite frontend in a browser without the Tauri backend (required for ACP sessions, persistence, keyring, and MCP). Always use `npm run tauri dev` or the compiled binary.

<a id="en-usage"></a>

### Usage

#### Drawer and main controls

- **Open and close:** hover the center of the top edge (or click the thin handle) to drop down the drawer. Press **Pinned open** (`Pin`) to temporarily disable auto-collapse; press `Esc` or the up-arrow button to collapse it.
- **Single instance:** re-launching `roomie` while it is already running focuses the existing instance instead of opening a duplicate window.
- **Resize:** drag the left/right edges to adjust width between **35%** and **70%** of the screen, and the bottom edge to adjust height.
- **Permission profiles:** click the header badge to cycle between:
  - **`Ask`** — asks for explicit confirmation on sensitive operations via the *Allow / Always allow / Deny / Always deny* banner.
  - **`Auto-Edit`** — automatically approves file edits while prompting for shell commands.
  - **`Full-Auto`** — automatically approves requests; always shows a high-visibility indicator in the open drawer header and coral-orange mascot glow, and on the collapsed handle during active states or on hover.
  - *Notice:* ACP v1 is a cooperative protocol and not an OS sandbox; agents run with your user privileges.

#### Chat, attachments, and quick commands

- **Multiline composer:** `Enter` sends the prompt, `Shift+Enter` inserts a newline. Supports bulleted (`- `) and numbered (`1. `) lists with `Tab` / `Shift+Tab` indentation.
- **`@path` references and `/` commands:** type `@` to search and attach files from the active `cwd`, or `/` to browse dynamic commands exposed by the harness (`available_commands_update`).
- **Attachments and images:** use the `+` button, drag files onto the drawer, or paste images with `Ctrl+V`. Sent messages show file-type icon cards and clickable image previews (with lightbox zoom) above the message bubble. Non-image files inside `cwd` are sent as `resource_link` (`file://...`) without the 512 KB limit.
- **Links in chat:** use `Ctrl+Click` (`Cmd+Click` on macOS) on links returned by the agent to open web pages (`http`, `https`, `mailto`) or local files/folders (`file://`, absolute paths, or paths relative to the chat `cwd`) with the OS default application.
- **In-app context menu:** right-click a message to **Reply quoting**, **Copy selection**, **Copy message**, **Paste into prompt**, or **Select all in message**.
- **Stop and history:** cancel an in-flight turn (`session/cancel`). Toggle the unified **Workspace Sidebar** (`Ctrl+B`, or `Ctrl+K` to jump straight to search) for companion status, harness switching, clickable `cwd`, full-text search (SQLite FTS5), inline-rename, or delete conversations. Chats are saved automatically in `roomie.db` (migrating any legacy `history.json`) and reattached to their original ACP session on restart. Use **Temp** (`Ctrl+Shift+N`) for **temporary chats**: they live in a separate **Temporary** history tab backed by `<temp>/roomie-temp/history.json`, default their `cwd` to `<temp>/roomie-temp/chat-<id>`, stay available as long as that folder exists in `tmp`, and can be moved to regular history (**Save**) or deleted (**Discard** / **Clear**).
- **Opt-in screen capture (`roomie-screen`):** the monitor toggle in the composer toolbar is off by default for each chat. When enabled, the agent can call `capture_screen` (temporarily hiding `roomie` during capture, with no image saved permanently).

#### Remote Providers (OpenAI / Anthropic compatible)

1. Go to **Settings → API Models → Add Remote Provider**.
2. Enter `id`, display name, protocol, `baseUrl`, and API key (stored only in the OS keyring).
   - For **Anthropic-compatible** (`@ai-sdk/anthropic`), `baseUrl` must end with `/v1` (without `/messages`).
3. On save, `roomie` queries `<baseUrl>/models`, imports available models, and refreshes `opencode acp`. Expand the provider card to search, enable/disable individual models, or refresh the list.

#### MCP servers and Agent Skills

- **MCP (`Settings → MCP`):**
  - **Roomie MCP:** `roomie-screen` (`capture_screen`, scoped with per-chat ephemeral tokens revoked on session close) and `roomie-skills` (`list_skills`, `read_skill`, `create_skill`, `update_skill`, `delete_skill`, `list_mcp_servers`, `save_mcp_server`, `set_mcp_server_enabled`, `delete_mcp_server`, with confirmation modals for agent `save_mcp_server` and `delete_mcp_server`), running locally on loopback.
  - **User MCP:** add `stdio` or `http` servers saved in `config.toml`; use `{env:VAR_NAME}` placeholders for tokens in headers or `env`.
- **Skills (`Settings → Skills`):**
  - Manage Agent Skills (`SKILL.md`) stored in the default folder (`~/.config/roomie/skills/` on Linux, `%APPDATA%\roomie\skills\` on Windows) and extra folders.
  - The built-in **`skill-creator`**, **`mcp-manager`**, and **`mascot-designer`** skills are read-only (`Default`): `skill-creator` guides agents when creating, updating, or deleting user skills (always with a confirmation modal), `mcp-manager` guides agents when adding, updating, enabling/disabling, or deleting user MCP servers live without restarting (with a confirmation modal for deletes, excluding built-in `roomie-screen` and `roomie-skills`), and `mascot-designer` guides agents when listing, inspecting, creating variants or brand-new custom 2D pixel-art mascot bundles, updating, activating, or deleting them (with a confirmation modal for deletes; built-in `default` **Bit** is read-only).
- **Mascots (`Settings → Mascot`):**
  - Preview and select the active mascot (`default` **Bit** 2D pixel-art, plus any custom **2D** bundle stored in `~/.config/roomie/mascots/` / `%APPDATA%\roomie\mascots\`).
  - Every newly created mascot is a complete **2D appearance + animations bundle** covering all 15 roomie emotions and states (`idle`, `blink`, `happy`, `sad`, `cry`, `surprised`, `confused`, `love`, `thinking`, `tool_call`, `listening`, `permission`, `full_auto`, `done`, `error`).
  - Custom 2D mascots are stored as `<id>.json` (`PixelRect[]` + `animations` with safe motion presets and optional pixel `frames`).
  - Bundles can be edited live (metadata + JSON with preview and validation), previewed across all emotions/states, and deleted with a confirmation modal (automatically falling back to `default` if active).

#### Handoff to terminal or IDE

Click **Open in…** in the chat header to open the working directory in your IDE or safely close the ACP session (`session/close`) and resume it in a terminal. For OpenCode, the resume command automatically includes `OPENCODE_DB="<absolute_path>"`.

<a id="en-harnesses"></a>

### v1 Harnesses (priority order)

1. **OpenCode** (`opencode acp`) — primary harness and automatic runtime for custom API models (isolated `OPENCODE_DB`)
2. **Antigravity CLI** (`agy acp --stdio`)
3. **Codex** (`codex-acp` / configurable)
4. **Claude Code** (`claude-agent-acp`)
5. **Custom** (generic configurable ACP v1 adapter)

Out of scope for v1: `dsh` (DeepSeek Harness) and migration to ACP v2 until the spec is stable.

<a id="en-structure"></a>

### Repository structure

```text
roomie/
├── .github/workflows/          # CI matrix (ci.yml) and automated multi-OS release (release.yml)
├── packaging/
│   └── linux/                  # Portable install/uninstall scripts, .desktop, and Arch PKGBUILD template
├── docs/
│   └── screenshots/            # Italian screenshots used in the Italian README section
│       └── en/                 # English screenshots used in the English README section
├── src/                        # React + TypeScript + Vite frontend
│   ├── components/             # BitMascot, CollapsedHandle, CommandPaletteModal, ContextMenu,
│   │   │                       # CustomSelect, ErrorBoundary, HandoffModal,
│   │   │                       # MascotDeleteModal, MascotEditModal, MascotPreviewModal,
│   │   │                       # McpDeleteModal, McpSaveModal, MessageAttachments, MessageItem,
│   │   │                       # OrchestratorConfigModal, RichMessageContent, SettingsPanel,
│   │   │                       # SkillDeleteModal, TooltipOverlay, UnsavedSettingsModal,
│   │   │                       # WorkspaceSidebar
│   │   └── settings/           # GeneralSettings, HarnessesSettings, ProvidersSettings,
│   │                           # McpSettings, SkillsSettings, SnippetsSettings,
│   │                           # PermissionsSettings, MascotSettings, SettingsPrimitives
│   ├── hooks/                  # useAcpSessions, useContextMenu, useDrawerLifecycle,
│   │                           # useModalFocusTrap
│   ├── lib/                    # attachments, commandArgs, composerList, diff, drawerSurface,
│   │                           # exportMarkdown, history, i18n (en/it), ipc (single Tauri wrapper),
│   │                           # mascotEmotion, mascotValidation, orchestrator, security
│   │                           # (+ Vitest *.test.ts)
│   ├── styles/                 # Modular CSS (tokens, shell, chat, settings, overlays)
│   ├── types/                  # TS types mirrored with Rust (drawer, acp, providers, context, mascot)
│   ├── App.tsx                 # Drawer shell + lazy modals/settings orchestration
│   └── styles.css              # Design system stylesheet entry point
├── src-tauri/                  # Rust / Tauri v2 backend
│   ├── icons/                  # icon.png / icon.ico / tray.png used by tauri::generate_context!()
│   ├── src/
│   │   ├── platform/           # Only place with OS-specific APIs (linux.rs, windows.rs)
│   │   ├── acp/                # Full-duplex ACP v1 client, AcpManager, adapters/,
│   │   │                       # mcp_http.rs, orchestrator.rs, orchestrator_mcp.rs,
│   │   │                       # screen_mcp.rs, skills_mcp.rs, and stream_coalescer.rs
│   │   ├── mascot/             # Custom 2D mascot bundles, validation, and storage
│   │   ├── providers/          # Remote provider registry, local TCP discovery, OpenCode injection
│   │   ├── context/            # cwd validation, @path indexer, secret filter
│   │   ├── stt/                # Push-to-talk audio capture and pre-prompt STT transcription
│   │   ├── handoff/            # External terminal/IDE launch after session/close
│   │   ├── storage/            # Atomic config.toml, history.json, and roomie.db persistence
│   │   ├── drawer/             # Drawer state, settings validation, language, skills, and MCP
│   │   ├── commands/           # Thin #[tauri::command] handlers
│   │   ├── notifications.rs    # Localized OS notification dispatch when collapsed/unfocused
│   │   └── error.rs            # Unified IPC-serializable errors
│   ├── tests/
│   │   ├── mock_acp_server/    # Mock ACP v1 JSON-RPC server over stdio for automated tests
│   │   └── acp_invariants.rs   # Streaming, permission, fs/write_text_file, OpenCode DB, and secret tests
│   ├── Cargo.toml
│   └── tauri.conf.json
├── vitest.config.ts            # Vitest configuration for frontend unit tests
├── AGENTS.md                   # Architecture, invariants, and agent guidelines
├── CONTRIBUTING.md             # Contributor setup, checks, and PR guidelines
├── SECURITY.md                 # Vulnerability reporting and trust model
├── SPECS.md                    # Technical and functional specifications v1.0
├── CHANGELOG.md                # Change log (Keep a Changelog)
└── LICENSE                     # MIT License
```

<a id="en-dev"></a>

### Development, checks, and tests

```bash
# Frontend typecheck, unit tests, and build
npx tsc --noEmit
npm test
npm run build

# Rust backend check, clippy, and automated tests
cargo check --manifest-path src-tauri/Cargo.toml --all-targets
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml

# Check with full feature set (bundled SQLite, native keyring, Tokio)
cargo check --manifest-path src-tauri/Cargo.toml --features full
```

<a id="en-security"></a>

### Security and privacy

- **No plaintext secrets:** API keys live only in the OS keyring (Secret Service on Linux, Windows Credential Manager on Windows; service `roomie`) and are never written to `config.toml`, `roomie.db`, logs, or returned to the React frontend.
- **OpenCode DB isolation:** `opencode acp` is launched with a dedicated absolute `OPENCODE_DB` (`opencode-roomie.db`), while sharing global config and `auth.json`.
- **Privacy:** clipboard and active window title are never read or sent automatically; `roomie-screen` capture is strictly opt-in per chat and disabled by default.
- **`fs/write_text_file` containment:** writes inside the session `cwd` proceed immediately; writes outside `cwd` (including symlink/traversal escapes) require explicit user confirmation (*Allow once*, *Allow always* for that directory, or *Deny*) under `Ask` and `Auto-Edit`, while `Full-Auto` auto-approves them.
- **Protected MCP bridges:** `roomie-screen` and `roomie-skills` listen only on loopback with an ephemeral token, anti-traversal checks (`canonicalize` + `starts_with`), and a 512 KB cap on skill files read/written via MCP.
- **ACP v1 trust model:** ACP v1 is a cooperative protocol, not an OS sandbox. `Full-Auto` mode always displays a high-visibility indicator in the open drawer header and coral-orange mascot glow, and on the collapsed handle during active states or on hover.

<a id="en-paths"></a>

### Runtime paths

| Resource | Linux | Windows |
| --- | --- | --- |
| `roomie` config | `~/.config/roomie/config.toml` | `%APPDATA%\roomie\config.toml` |
| User skills | `~/.config/roomie/skills/` | `%APPDATA%\roomie\skills\` |
| Custom mascots | `~/.config/roomie/mascots/` | `%APPDATA%\roomie\mascots\` |
| `roomie` metadata & history DB (SQLite FTS5) | `~/.local/share/roomie/roomie.db` | `%LOCALAPPDATA%\roomie\roomie.db` |
| Legacy history (auto-migrated to `.migrated.bak`) | `~/.local/share/roomie/history.json` | `%LOCALAPPDATA%\roomie\history.json` |
| Isolated OpenCode DB | `~/.local/share/roomie/opencode-roomie.db` | `%LOCALAPPDATA%\roomie\opencode-roomie.db` |
| Managed `whisper.cpp` & GGML models | `~/.local/share/roomie/whisper/` | `%LOCALAPPDATA%\roomie\whisper\` |
| Shared OpenCode config/auth | `~/.config/opencode/` + `~/.local/share/opencode/auth.json` | `%USERPROFILE%\.config\opencode\` |
| OS keyring (`service`) | `roomie` (Secret Service) | `roomie` (Windows Credential Manager) |
| Internal env vars | `ROOMIE_*` prefix | `ROOMIE_*` prefix |

<a id="en-docs"></a>

### Documentation

- [SPECS.md](SPECS.md) — technical and functional specifications v1.0
- [AGENTS.md](AGENTS.md) — architecture, invariants, and development agent instructions
- [CONTRIBUTING.md](CONTRIBUTING.md) — contributor setup, checks, and PR guidelines
- [SECURITY.md](SECURITY.md) — vulnerability reporting and security model
- [CHANGELOG.md](CHANGELOG.md) — project changelog

<a id="en-license"></a>

### License

Released under the [MIT License](LICENSE).

---

<a id="italiano"></a>

## Italiano

### Indice

- [Stato del progetto](#it-status)
- [Panoramica](#it-overview)
- [Screenshot delle funzionalità](#it-screenshots)
- [Installazione](#it-installation)
  - [Pacchetti precompilati (consigliato)](#it-prebuilt)
    - [Debian / Ubuntu / Linux Mint / Pop!_OS](#it-install-deb)
    - [Fedora / famiglia RHEL](#it-install-rpm-fedora)
    - [openSUSE](#it-install-rpm-opensuse)
    - [Arch Linux / CachyOS / EndeavourOS / Manjaro](#it-install-arch)
    - [Linux portabile (`.tar.gz`)](#it-install-tarball)
    - [Windows 10/11](#it-install-windows)
    - [Verifica checksum](#it-verify-checksums)
  - [Compilazione da sorgente](#it-build-source)
- [Utilizzo](#it-usage)
- [Harness v1 (ordine di priorità)](#it-harnesses)
- [Struttura del repository](#it-structure)
- [Sviluppo, check e test](#it-dev)
- [Sicurezza e privacy](#it-security)
- [Percorsi runtime](#it-paths)
- [Documentazione](#it-docs)
- [Licenza](#it-license)

<a id="it-status"></a>

> **Stato del progetto:**
> - **Backend Rust / Tauri v2 (`src-tauri/`):** compilazione e suite di test automatici verificate su Linux. Client ACP v1 full-duplex su stdio con streaming eventi in tempo reale (`roomie://acp-stream`), persistenza e ripresa sessioni cross-harness, gestione `session/request_permission`, `fs/read_text_file`, `fs/write_text_file`, normalizzazione `configOptions`, iniezione `OPENCODE_DB` + `OPENCODE_CONFIG_CONTENT` con `{env:VAR_NAME}`, persistenza atomica di `config.toml` e storico SQLite FTS5 in `roomie.db` (con migrazione automatica di `history.json` legacy), soppressione fullscreen nativa (KWin 6 D-Bus + Hyprland/Sway/X11; Win32 `SHQueryUserNotificationState` implementato per Windows), **system tray** (`ksni` / tray Windows), **shortcut globale** (portal `GlobalShortcuts` / X11 / Win32), **autostart al login** (`--autostart`), **STT push-to-talk pre-prompt** (Whisper CLI locale o API OpenAI-compatibile), keyring OS, discovery TCP locale base e server MCP built-in (`roomie-screen`, `roomie-skills`).
> - **Frontend React / TypeScript (`src/`):** UI collegata esclusivamente al backend Tauri reale, con localizzazione **Inglese (predefinito) e Italiano**, mascotte integrata **Bit** (2D pixel-art) oltre al supporto a bundle mascotte **2D** custom, set di icone app arrotondate di Roomie, rendering Markdown GFM e HTML sanitizzato, menu contestuale in-app, tooltip in-page compatibili con Wayland, dettatura push-to-talk nel composer (`Alt+M` / hold-to-talk / click-toggle), gestione completa di **MCP** e **Skills** e modale di handoff.
> - **Verifica pendente:** verifica runtime end-to-end su un host Windows (compilazione e packaging NSIS/MSI Windows sono verificati in CI GitHub Actions; più eventuale test live su desktop Wayland di portal shortcut/tray/audio su Linux).
> - **Ancoraggio top-center su Linux Wayland:** la finestra OS viene dimensionata fino al 70% della larghezza logica del monitor e centrata in alto. Su Wayland carica dinamicamente `libgtk-layer-shell.so.0` se installata; altrimenti su KDE Plasma 6 attiva un fallback automatico via script KWin 6 (`qdbus6`, rimosso allo shutdown).

<a id="it-overview"></a>

### Panoramica

`roomie` offre accesso immediato e non invasivo ad agenti di coding e modelli LLM senza uscire dal flusso di lavoro corrente:

- **Drawer sul bordo superiore:** collassato in una barra sottile (4–6 px) con indicatori di stato e badge ad alta visibilità in modalità `Full-Auto`; apertura tramite hover o click sull'handle, auto-collasso con isteresi (sospeso con `Pin`, drag-and-drop, modali, dropdown, menu contestuale o cronologia aperti), ridimensionabile dal **35% al 70%** della larghezza dello schermo (min `640 px`) e in altezza.
- **UI multilingua:** supporta **Inglese (predefinito)** e **Italiano**, selezionabili a runtime in **Impostazioni → Generale → Aspetto → Lingua** e salvati in `config.toml` (applicati anche alle notifiche di sistema).
- **Due rami runtime separati su ACP v1:**
  - **Harness esterni nativi:** mantengono il proprio loop agentico, autenticazione, tool e selettori (`opencode`, `agy`, `codex`, `claude_code`, `custom`).
  - **Provider Remoti (via OpenCode):** OpenAI-compatibili e Anthropic-compatibili (`/v1` senza `/messages`), persistiti in `config.toml` senza segreti in chiaro. Al salvataggio interrogano automaticamente `/models`, importano i modelli disponibili con filtri/toggle nelle Impostazioni e ri-sincronizzano subito `opencode acp`. È inoltre presente il probe TCP base per server locali.
- **MCP e Agent Skills integrati:** bridge MCP locali protetti da token effimero (`roomie-screen` per cattura schermo opt-in per singola chat escludendo `roomie`, `roomie-skills` per leggere/creare/aggiornare/eliminare `SKILL.md` e `roomie-orchestrator` per il passaggio istantaneo del piano nella modalità Orchestratore cross-harness), più supporto a server MCP utente `stdio` e `http`.
- **Modalità Orchestratore cross-harness (opt-in):** attivabile da **Impostazioni → Agenti** per mostrare la pillola **Orchestratore** con icona ingranaggio accanto agli harness disponibili. Abbina un modello **Orchestratore** e un **Esecutore** `(harness, modello, reasoning effort)` (stesso harness o harness diversi) con il profilo permessi globale condiviso (`Ask` / `Auto-Edit` / `Full-Auto`), scegli tra **`Plan`** (approvazione manuale del piano prima dell'esecuzione) e **`Build`** (avvio immediato) e lascia che l'orchestratore verifichi e iteri automaticamente (fino a `max_iterations`, default `5`).
- **Chat avanzata e handoff:** mascotte 2D pixel-art interattiva **Bit** (eye-tracking sul cursore, blink e animazioni dichiarative per emozioni e stati; bundle custom 2D supportati) reattiva agli stati e alle emozioni dell'agente, streaming di testo/ragionamento/tool call/diff unificati (con copia e Apri nell'IDE sul primo hunk), badge live di retry/compaction, Markdown GFM e HTML sanitizzato (tabelle, task list, callout GitHub, colori inline sicuri, blocchi codice con copia), banner interattivo `session/request_permission`, risposta citata dal menu contestuale, allegati (`+`, drag-and-drop, `Ctrl+V` immagini, cattura manuale area schermo su Linux e Windows, riferimenti automatici in `cwd`), guardia capacità immagini pre-invio, guardiano anti-segreti pre-invio (`[REDACTED]` / invia comunque / annulla), coda prompt durante turno attivo, autocomplete `@path` `.gitignore`-aware, comandi slash dinamici (`/`) più snippet personalizzati, preset preferiti (`harness + modello + reasoning`) e Command Palette `Ctrl+Shift+P`, `session/fork` ed export Markdown, cronologia avanzata in sidebar (Pin, Oggi/Ieri/Ultimi 7 giorni/Più vecchie, filtri harness/`cwd`, indicatori non letti e disconnessione con **Riconnetti / Riprendi**), selettore rapido `cwd` recenti/fissate con badge branch Git/dirty, gestione live adapter ACP custom, spegnimento automatico opzionale adapter inattivi, submenu `Stato harness` nella system tray, UI auto-discovery server locali, font monospace e ritardo apertura hover configurabili, login guidato `terminal-auth` (con polling automatico) e fallback reversibile OpenCode, notifiche OS (`TaskCompleted`, `TaskFailed`, `AuthRequired`, `PermissionRequested`) con deep-link, tab Impostazioni *Permessi* per regole persistenti, smoke test agentico read-only per provider remoti, telemetria compatta di turno e handoff pulito verso terminale/IDE.

<a id="it-screenshots"></a>

### Screenshot delle funzionalità

#### Demo animate

| Barra laterale, permessi e Command Palette | Impostazioni a due pannelli e cambio tema |
| --- | --- |
| ![Demo barra laterale e permessi](docs/screenshots/demo-chat-sidebar.gif) | ![Demo impostazioni a due pannelli](docs/screenshots/demo-settings.gif) |
| Mostra/nascondi la sidebar unificata (`Ctrl+B`), cicla `Ask` → `Auto-Edit` → `Full-Auto`, apri lo switcher `cwd`, lancia la Command Palette (`Ctrl+Shift+P`) e filtra la cronologia inline. | Naviga tutte le 8 sezioni delle Impostazioni nella rail verticale e passa live dal tema Scuro al tema Chiaro con conferma **Applica**. |

| Modalità Orchestratore cross-harness | Drawer compatto responsive e handle sul bordo superiore |
| --- | --- |
| ![Demo modalità Orchestratore cross-harness](docs/screenshots/demo-orchestrator.gif) | ![Demo drawer compatto e collasso](docs/screenshots/demo-compact-drawer.gif) |
| Passa alla pillola **Orchestratore**, revisiona un piano di esecuzione in sospeso, configura la coppia Orchestratore/Esecutore dalla modale e approva il passaggio a **Build**. | Sui viewport stretti la sidebar si apre come overlay slide-over con scrim e si richiude nell'handle sottile sul bordo superiore. |

#### Chat principale, tema chiaro e stato permessi

| Tema scuro — Panoramica | Tema chiaro — Profilo `Auto-Edit` |
| --- | --- |
| ![Chat principale tema scuro](docs/screenshots/01-chat-overview.png) | ![Chat principale tema chiaro](docs/screenshots/02-chat-light-theme.png) |
| Drawer aperto con top bar unificata, `WorkspaceSidebar` (badge branch Git, chat `Temp`, filtri harness, gruppi `FISSATE`/`OGGI`/`IERI`), mascotte `Bit`, callout `[!TIP]`, tabella GFM, task list, blocco codice con copia, telemetria compatta di turno e selettori modello/reasoning. | Stesso flusso in tema chiaro (*Soft Alabaster*) con profilo `Auto-Edit`. |

| Banner richiesta permessi e risposta citata | Barra laterale unificata e ricerca |
| --- | --- |
| ![Banner richiesta permessi](docs/screenshots/03-permission-banner.png) | ![Barra laterale unificata con ricerca](docs/screenshots/04-history-drawer.png) |
| Richiesta interattiva `session/request_permission` (*Consenti*, *Consenti sempre*, *Nega*, *Nega sempre*), citazione di un messaggio precedente e stato `Chiede permesso` sulla mascotte `Bit`. | Barra laterale sinistra richiudibile con card mascotte `Bit`, switcher harness a 2 colonne con pillola **Orchestratore**, switcher rapido `cwd`, ricerca inline FTS5 (`Ctrl+K`) e tab `Cronologia`/`Temporanee`. |

#### Modalità Orchestratore, Command Palette, handoff e handle collassato

| Modalità Orchestratore (card `Piano`) | Command Palette (`Ctrl+Shift+P`) |
| --- | --- |
| ![Modalità Orchestratore cross-harness](docs/screenshots/12-orchestrator-mode.png) | ![Modale Command Palette](docs/screenshots/13-command-palette.png) |
| Card di pianificazione cross-harness con Esecutore target, passaggi numerati, comando di verifica e pulsanti interattivi **Approva e avvia Build** / **Rifiuta**. | Launcher rapido da tastiera tra azioni, chat, chat temporanee, cartelle, snippet e skill. |

| Modale handoff (`Apri in…`) | Handle collassato (`Full-Auto`) |
| --- | --- |
| ![Modale handoff](docs/screenshots/05-handoff-modal.png) | ![Handle collassato Full-Auto](docs/screenshots/06-collapsed-handle.png) |
| Riepilogo della sessione per aprire il progetto nell'IDE o chiudere pulitamente ACP (`session/close`) e riprendere nel terminale con `OPENCODE_DB` dedicato. | Barra sottile ancorata al bordo superiore quando il drawer è chiuso, con colore/bagliore ad alta visibilità coerente con il profilo `Full-Auto`. |

#### Impostazioni

| Generale | Agenti (Harness ACP v1 e Orchestratore) |
| --- | --- |
| ![Impostazioni Generale](docs/screenshots/07-settings-general.png) | ![Impostazioni Agenti](docs/screenshots/08-settings-harnesses.png) |
| Tema (`Scuro` / `Chiaro` / `Sistema`), lingua (`English` / `Italiano`), font monospace, modalità finestra, ritardo hover, auto-collasso, notifiche e dettatura. | Toggle e card di configurazione dell'**Orchestratore** cross-harness, ordine di priorità harness, percorso `OPENCODE_DB` isolato, toggle per singolo harness e **Verifica connessione**. |

| Modelli API — Provider Remoti | MCP (Roomie MCP & User MCP) |
| --- | --- |
| ![Impostazioni Provider Remoti](docs/screenshots/09-settings-providers.png) | ![Impostazioni MCP](docs/screenshots/10-settings-mcp.png) |
| Provider OpenAI/Anthropic-compatibili con `Key salvata`, **Test agentico**, discovery server locali, lista modelli espandibile con ricerca, badge contesto/vision e toggle. | Server built-in (`roomie-screen`, `roomie-skills`) e configurazione dei server MCP utente (`stdio` e `http`) persistiti in `config.toml`. |

| Skills (`SKILL.md`) | Snippet (comandi `/` personalizzati) |
| --- | --- |
| ![Impostazioni Skills](docs/screenshots/11-settings-skills.png) | ![Impostazioni Snippet](docs/screenshots/14-settings-snippets.png) |
| Elenco delle Agent Skills con badge `Predefinita` per le skill built-in `skill-creator`, `mcp-manager` e `mascot-designer`, toggle abilita/disabilita, eliminazione confermata e cartelle extra. | Template di prompt riutilizzabili richiamabili con comandi `/` personalizzati o mostrati come card rapide nelle nuove chat. |

| Permessi (regole advisory) | Mascotte (bundle 2D pixel-art) |
| --- | --- |
| ![Impostazioni Permessi](docs/screenshots/15-settings-permissions.png) | ![Impostazioni Mascotte](docs/screenshots/16-settings-mascot.png) |
| Regole persistenti *Consenti sempre* / *Nega sempre* (incluse allowlist per scritture esterne) con revoca singola e avviso sul modello cooperativo ACP v1. | Mascotte integrata **Bit** (`Predefinita`) e bundle mascotte 2D pixel-art custom (es. **Byte**) con pulsanti di anteprima live per tutte le 14 emozioni/stati. |

<a id="it-installation"></a>

### Installazione

<a id="it-prebuilt"></a>

#### Opzione A — Pacchetti precompilati (consigliato)

Scarica l'ultima release da [GitHub Releases](https://github.com/HH-Tips/roomie/releases). Su Linux tutti i pacchetti si appoggiano alle librerie `webkit2gtk-4.1` e `gtk3` native della distro (invece di AppImage) per un rendering coerente su Wayland e NVIDIA.

<a id="it-install-deb"></a>

##### Debian / Ubuntu / Linux Mint / Pop!_OS

```bash
# Installazione
sudo apt install ./roomie_*_amd64.deb

# Disinstallazione
sudo apt remove roomie
```

<a id="it-install-rpm-fedora"></a>

##### Fedora / famiglia RHEL

```bash
# Installazione
sudo dnf install ./roomie-*.x86_64.rpm

# Disinstallazione
sudo dnf remove roomie
```

<a id="it-install-rpm-opensuse"></a>

##### openSUSE

```bash
# Installazione
sudo zypper install ./roomie-*.x86_64.rpm

# Disinstallazione
sudo zypper remove roomie
```

<a id="it-install-arch"></a>

##### Arch Linux / CachyOS / EndeavourOS / Manjaro

Scarica il file **`PKGBUILD`** allegato alla release in una cartella vuota, poi esegui:

```bash
# Scarica il tarball della release, verifica lo SHA256, installa le dipendenze e roomie-bin
makepkg -si

# Disinstallazione
sudo pacman -R roomie-bin
```

Dipendenze opzionali:
- `gtk-layer-shell` — ancoraggio nativo Wayland sul bordo superiore per compositor wlroots (Hyprland, Sway)
- `libsecret` — backend keyring Secret Service

<a id="it-install-tarball"></a>

##### Linux portabile (`.tar.gz`, senza `sudo` per l'installazione)

1. Verifica che le librerie runtime di sistema siano installate:
   - **Debian / Ubuntu:** `sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0 libdbus-1-3`
   - **Fedora:** `sudo dnf install webkit2gtk4.1 gtk3 dbus-libs`
   - **openSUSE:** `sudo zypper install libwebkit2gtk-4_1-0 gtk3 libdbus-1-3`
   - **Arch / CachyOS:** `sudo pacman -S --needed webkit2gtk-4.1 gtk3 dbus`
2. Estrai ed esegui lo script (installa in `~/.local/bin` e `~/.local/share`):
   ```bash
   tar -xzf roomie-*-linux-x86_64.tar.gz
   cd roomie-*-linux-x86_64
   ./install.sh

   # Disinstallazione (mantiene ~/.config/roomie e ~/.local/share/roomie)
   ./uninstall.sh
   ```

<a id="it-install-windows"></a>

##### Windows 10/11

Scarica uno degli eseguibili Windows da [GitHub Releases](https://github.com/HH-Tips/roomie/releases):
- **Installer NSIS (`roomie_*_x64-setup.exe`)** — installer standard (consigliato).
- **Pacchetto MSI (`roomie_*_x64_en-US.msi`)** — installer Windows MSI.
- **Eseguibile portabile (`roomie-*-windows-x64-portable.exe`)** — eseguibile direttamente senza installazione.

Richiede [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) (preinstallato su Windows 11).

<a id="it-verify-checksums"></a>

##### Verifica checksum (opzionale)

```bash
sha256sum -c --ignore-missing SHA256SUMS.txt
```

<a id="it-build-source"></a>

#### Opzione B — Compilazione da sorgente

##### 1. Prerequisiti comuni

- **Node.js** (≥ 18) e `npm`
- **Rust** (`rustup`, `cargo`, `rustc` ≥ 1.77)
- **Almeno un harness ACP v1** installato sul sistema (consigliato: [OpenCode](https://opencode.ai/), usato anche come runtime automatico per i modelli API custom)

##### 2. Dipendenze di sistema

###### Linux (Wayland / X11)

Librerie richieste da Tauri v2, WebKitGTK e keyring Secret Service:

**Debian / Ubuntu:**

```bash
sudo apt update
sudo apt install -y build-essential curl pkg-config libssl-dev \
  libwebkit2gtk-4.1-dev libgtk-3-dev libsecret-1-dev libayatana-appindicator3-dev \
  libgtk-layer-shell0
```

**Fedora:**

```bash
sudo dnf install -y gcc pkg-config openssl-devel \
  webkit2gtk4.1-devel gtk3-devel libsecret-devel libayatana-appindicator-gtk3-devel \
  gtk-layer-shell
```

**openSUSE:**

```bash
sudo zypper install -y gcc pkg-config libopenssl-devel \
  webkit2gtk4.1-devel gtk3-devel libsecret-devel \
  libayatana-appindicator3-devel gtk-layer-shell-devel
```

**Arch Linux:**

```bash
sudo pacman -S --needed base-devel openssl webkit2gtk-4.1 gtk3 libsecret libayatana-appindicator gtk-layer-shell
```

> **Nota (Linux Wayland):** Su **KDE Plasma 6**, `roomie` usa lo script KWin 6 (`qdbus6`) per l'ancoraggio al bordo superiore (saltando `gtk-layer-shell` per evitare conflitti di ancoraggio su KWin 6.8.4 con `gtk-layer-shell` 0.10.1). Sugli altri compositor Wayland (es. Sway, Hyprland), `gtk-layer-shell` (`libgtk-layer-shell0`) abilita l'ancoraggio nativo `zwlr_layer_shell_v1` se installata. Dove l'ancoraggio al bordo superiore non è disponibile (es. GNOME/Mutter Wayland o senza `gtk-layer-shell`/scripting KWin), `roomie` si apre automaticamente come **finestra normale con i bordi di sistema** (spostabile e ridimensionabile come una normale finestra). Sui sistemi che supportano l'ancoraggio puoi scegliere tra **Drawer ancorato** e **Finestra nativa** in **Impostazioni → Generale → Drawer** (`window_mode` in `config.toml`).

###### Windows 10/11

- [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) (preinstallato su Windows 11)
- Visual Studio Build Tools con il carico di lavoro **"Desktop development with C++"**
- Nota: compilazione e packaging degli installer Windows sono verificati in CI; il comportamento runtime overlay/capture non è ancora stato verificato end-to-end su un host Windows.

##### 3. Clonazione e installazione dipendenze

```bash
git clone https://github.com/HH-Tips/roomie.git
cd roomie
npm install
```

##### 4. Installazione di uno o più harness ACP v1

`roomie` rileva automaticamente i binari nel `PATH` e nelle directory utente più comuni (es. `~/.opencode/bin`, `~/.local/bin`):

- **OpenCode (consigliato):** installa `opencode` e verifica che `opencode acp` sia eseguibile.
- **Antigravity CLI:** `agy acp --stdio` (login con `agy acp --login`).
- **Codex:** `codex-acp` (configurabile).
- **Claude Code:** `claude-agent-acp` (`@agentclientprotocol/claude-agent-acp`).

##### 5. Avvio in sviluppo o build desktop

```bash
# Avvio in modalità sviluppo con backend Tauri reale
npm run tauri dev

# Build bundle di produzione (Tauri)
npm run tauri build

# Opzionale: build backend Rust con SQLite bundled, keyring nativo e runtime Tokio
cargo build --manifest-path src-tauri/Cargo.toml --release --features full
```

> **Nota:** avviare solo `npm run dev` apre il frontend Vite nel browser senza il backend Tauri (necessario per sessioni ACP, persistenza, keyring e MCP). Usa sempre `npm run tauri dev` o il binario compilato.

<a id="it-usage"></a>

### Utilizzo

#### Drawer e controlli principali

- **Aprire e chiudere:** passa il mouse al centro del bordo superiore (oppure clicca l'handle sottile) per far scendere il drawer. Premi il pulsante **Bloccato aperto** (`Pin`) per disabilitare temporaneamente l'auto-collasso; premi `Esc` o la freccia verso l'alto per collassarlo.
- **Istanza singola:** riavviare `roomie` mentre è già in esecuzione porta in primo piano la finestra esistente invece di aprirne una seconda.
- **Ridimensionare:** trascina i bordi laterali (sinistro/destro) per regolare la larghezza tra il **35%** e il **70%** dello schermo, e il bordo inferiore per modificare l'altezza.
- **Profili permessi:** clicca il badge nell'header per passare tra:
  - **`Ask`** — chiede conferma esplicita per ogni operazione sensibile tramite il banner *Consenti / Consenti sempre / Nega / Nega sempre*.
  - **`Auto-Edit`** — approva automaticamente le modifiche ai file mantenendo la richiesta sui comandi shell.
  - **`Full-Auto`** — approva automaticamente le richieste; mostra sempre un indicatore ad alta visibilità nell'header del drawer aperto e bagliore corallo-arancio sulla mascotte, e sull'handle collassato durante gli stati attivi o al passaggio del mouse.
  - *Avviso:* ACP v1 è un protocollo cooperativo e non una sandbox OS; gli agenti eseguono con i privilegi dell'utente.

#### Chat, allegati e comandi rapidi

- **Composer multiriga:** `Invio` invia il prompt, `Shift+Invio` va a capo. Supporta elenchi puntati (`- `) e numerati (`1. `) con indentazione `Tab` / `Shift+Tab`.
- **Riferimenti `@path` e comandi `/`:** digita `@` per cercare e allegare file della `cwd` attiva, oppure `/` per aprire i comandi esposti dinamicamente dall'harness (`available_commands_update`).
- **Allegati e immagini:** usa il pulsante `+`, trascina file nel drawer o incolla immagini con `Ctrl+V`. I messaggi inviati mostrano sopra la bolla le card con icona per tipo file e le anteprime cliccabili delle immagini (con ingrandimento lightbox). I file non-immagine presenti nella `cwd` vengono inviati come `resource_link` (`file://...`) senza limite di 512 KB.
- **Link nella chat:** usa `Ctrl+Click` (`Cmd+Click` su macOS) sui collegamenti restituiti dall'agente per aprire pagine web (`http`, `https`, `mailto`) o file/cartelle locali (`file://`, percorsi assoluti o relativi alla `cwd` della chat) con l'applicazione predefinita del sistema.
- **Menu contestuale in-app:** fai click destro su un messaggio per **Rispondi citando**, **Copia selezione**, **Copia messaggio**, **Incolla nel prompt** o **Seleziona tutto nel messaggio**.
- **Stop e cronologia:** durante uno streaming puoi interrompere il turno (`session/cancel`). Mostra o nascondi la **barra laterale unificata** (`Ctrl+B`, oppure `Ctrl+K` per andare direttamente alla ricerca) con stato mascotte, switcher harness, `cwd` cliccabile, ricerca full-text (SQLite FTS5), rinomina inline ed eliminazione conversazioni. Le chat vengono salvate automaticamente in `roomie.db` (migrando eventuale `history.json` legacy) e riagganciate alla sessione ACP originale al riavvio. Usa **Temp** (`Ctrl+Shift+N`) per le **chat temporanee**: hanno una tab **Temporanee** separata salvata in `<temp>/roomie-temp/history.json`, usano di default `<temp>/roomie-temp/chat-<id>`, restano disponibili finché la cartella esiste in `tmp`, e possono essere spostate in cronologia (**Salva**) o eliminate (**Elimina** / **Svuota**).
- **Cattura schermo opt-in (`roomie-screen`):** nella barra del composer il toggle monitor è disattivato di default per ogni chat. Quando lo attivi, l'agente può chiamare `capture_screen` (con `roomie` nascosto temporaneamente durante lo scatto e nessuna immagine salvata in modo permanente).

#### Provider Remoti (OpenAI / Anthropic compatibili)

1. Vai in **Impostazioni → Modelli API → Aggiungi Provider Remoti**.
2. Inserisci `id`, nome visualizzato, protocollo, `baseUrl` e API key (salvata solo nel keyring OS).
   - Per **Anthropic-compatibili** (`@ai-sdk/anthropic`), il `baseUrl` deve terminare con `/v1` (senza `/messages`).
3. Al salvataggio, `roomie` interroga automaticamente `<baseUrl>/models`, importa i modelli disponibili e aggiorna `opencode acp`. Espandi la card del provider per cercare, abilitare/disabilitare singoli modelli o aggiornare la lista.

#### Server MCP e Agent Skills

- **MCP (`Impostazioni → MCP`):**
  - **Roomie MCP:** `roomie-screen` (`capture_screen`, protetto da token effimeri per singola chat revocati alla chiusura della sessione) e `roomie-skills` (`list_skills`, `read_skill`, `create_skill`, `update_skill`, `delete_skill`, `list_mcp_servers`, `save_mcp_server`, `set_mcp_server_enabled`, `delete_mcp_server`, con modali di conferma per `save_mcp_server` e `delete_mcp_server` richiesti dall'agente), attivi localmente su loopback.
  - **User MCP:** aggiungi server `stdio` o `http` salvati in `config.toml`; per eventuali token negli header o `env`, usa placeholder `{env:VAR_NAME}`.
- **Skills (`Impostazioni → Skills`):**
  - Gestisci le Agent Skills (`SKILL.md`) salvate nella cartella predefinita (`~/.config/roomie/skills/` su Linux, `%APPDATA%\roomie\skills\` su Windows) e nelle cartelle extra.
  - Le skill **`skill-creator`**, **`mcp-manager`** e **`mascot-designer`** sono incluse in sola lettura (`Predefinita`): `skill-creator` guida l'agente nella creazione, aggiornamento ed eliminazione (sempre con modale di conferma) delle skill utente, `mcp-manager` lo istruisce su come aggiungere, modificare, abilitare/disabilitare ed eliminare (con modale di conferma) i server MCP utente a caldo senza riavvio (eccetto i built-in `roomie-screen` e `roomie-skills`), e `mascot-designer` consente di elencare, ispezionare, creare varianti o nuove mascotte custom 2D pixel-art da zero, modificarle, attivarle o eliminarle (con modale di conferma; la mascotte integrata `default` **Bit** è in sola lettura).
- **Mascotte (`Impostazioni → Mascotte`):**
  - Visualizza in anteprima e seleziona la mascotte attiva (`default` **Bit** 2D pixel-art, più eventuali bundle custom **2D** salvati in `~/.config/roomie/mascots/` / `%APPDATA%\roomie\mascots\`).
  - Ogni nuova mascotte è un **bundle completo 2D aspetto + animazioni** che copre tutte le 15 emozioni e stati di `roomie` (`idle`, `blink`, `happy`, `sad`, `cry`, `surprised`, `confused`, `love`, `thinking`, `tool_call`, `listening`, `permission`, `full_auto`, `done`, `error`).
  - Le mascotte **2D** custom sono salvate come `<id>.json` (`PixelRect[]` + `animations` con preset di movimento sicuri e `frames` pixel opzionali).
  - I bundle possono essere modificati live (metadati + JSON con anteprima e validazione), provati su tutte le emozioni/stati ed eliminati con modale di conferma (ripristinando automaticamente `default` se era attiva).

#### Handoff verso terminale o IDE

Clicca **Apri in…** nell'intestazione della chat per aprire la cartella di lavoro nel tuo IDE o chiudere in sicurezza la sessione ACP (`session/close`) e continuarla nel terminale. Per OpenCode il comando di resume include automaticamente `OPENCODE_DB="<percorso_assoluto>"`.

<a id="it-harnesses"></a>

### Harness v1 (ordine di priorità)

1. **OpenCode** (`opencode acp`) — harness primario e runtime sottostante per i modelli API custom (`OPENCODE_DB` isolato)
2. **Antigravity CLI** (`agy acp --stdio`)
3. **Codex** (`codex-acp` / configurabile)
4. **Claude Code** (`claude-agent-acp`)
5. **Custom** (adapter ACP v1 generico configurabile)

Fuori scope v1: `dsh` (DeepSeek Harness) e migrazione ad ACP v2 finché la specifica non è stabile.

<a id="it-structure"></a>

### Struttura del repository

```text
roomie/
├── .github/workflows/          # Matrix CI (ci.yml) e release automatica multi-OS (release.yml)
├── packaging/
│   └── linux/                  # Script install/uninstall portabili, .desktop e template PKGBUILD Arch
├── docs/
│   └── screenshots/            # Screenshot italiani usati nella sezione italiana del README
│       └── en/                 # Screenshot inglesi usati nella sezione inglese del README
├── src/                        # Frontend React + TypeScript + Vite
│   ├── components/             # BitMascot, CollapsedHandle, CommandPaletteModal, ContextMenu,
│   │   │                       # CustomSelect, ErrorBoundary, HandoffModal,
│   │   │                       # MascotDeleteModal, MascotEditModal, MascotPreviewModal,
│   │   │                       # McpDeleteModal, McpSaveModal, MessageAttachments, MessageItem,
│   │   │                       # OrchestratorConfigModal, RichMessageContent, SettingsPanel,
│   │   │                       # SkillDeleteModal, TooltipOverlay, UnsavedSettingsModal,
│   │   │                       # WorkspaceSidebar
│   │   └── settings/           # GeneralSettings, HarnessesSettings, ProvidersSettings,
│   │                           # McpSettings, SkillsSettings, SnippetsSettings,
│   │                           # PermissionsSettings, MascotSettings, SettingsPrimitives
│   ├── hooks/                  # useAcpSessions, useContextMenu, useDrawerLifecycle,
│   │                           # useModalFocusTrap
│   ├── lib/                    # attachments, commandArgs, composerList, diff, drawerSurface,
│   │                           # exportMarkdown, history, i18n (en/it), ipc (unico wrapper Tauri),
│   │                           # mascotEmotion, mascotValidation, orchestrator, security
│   │                           # (+ test Vitest *.test.ts)
│   ├── styles/                 # CSS modulare (tokens, shell, chat, settings, overlays)
│   ├── types/                  # Tipi TS specchiati con Rust (drawer, acp, providers, context, mascot)
│   ├── App.tsx                 # Shell drawer + orchestrazione lazy modali/impostazioni
│   └── styles.css              # Entry point del design system CSS
├── src-tauri/                  # Backend Rust / Tauri v2
│   ├── icons/                  # icon.png / icon.ico / tray.png usate da tauri::generate_context!()
│   ├── src/
│   │   ├── platform/           # Unico punto con API specifiche OS (linux.rs, windows.rs)
│   │   ├── acp/                # Client ACP v1 full-duplex, AcpManager, adapters/,
│   │   │                       # mcp_http.rs, orchestrator.rs, orchestrator_mcp.rs,
│   │   │                       # screen_mcp.rs, skills_mcp.rs e stream_coalescer.rs
│   │   ├── mascot/             # Bundle mascotte custom 2D: schema, validazione e persistenza
│   │   ├── providers/          # Registry provider remoti, discovery TCP locale, iniezione OpenCode
│   │   ├── context/            # Validazione cwd, indexer @path, filtro anti-segreti
│   │   ├── stt/                # Cattura audio push-to-talk e trascrizione STT pre-prompt
│   │   ├── handoff/            # Piano e avvio terminale/IDE esterno post session/close
│   │   ├── storage/            # Persistenza atomica config.toml, history.json e roomie.db
│   │   ├── drawer/             # Stato drawer, validazione impostazioni, lingua, skills e MCP
│   │   ├── commands/           # Handler #[tauri::command] sottili
│   │   ├── notifications.rs    # Dispatch notifiche OS localizzate quando collassato/unfocused
│   │   └── error.rs            # Errori unificati serializzabili via IPC
│   ├── tests/
│   │   ├── mock_acp_server/    # Binario mock ACP v1 JSON-RPC su stdio per test automatici
│   │   └── acp_invariants.rs   # Test streaming, permessi, fs/write_text_file, OpenCode DB e segreti
│   ├── Cargo.toml
│   └── tauri.conf.json
├── vitest.config.ts            # Configurazione Vitest per test unitari frontend
├── AGENTS.md                   # Architettura, vincoli e istruzioni operative
├── CONTRIBUTING.md             # Setup, controlli e linee guida per le PR
├── SECURITY.md                 # Segnalazione vulnerabilità e modello di fiducia
├── SPECS.md                    # Specifiche tecniche e funzionali v1.0
├── CHANGELOG.md                # Cronologia modifiche (Keep a Changelog)
└── LICENSE                     # Licenza MIT
```

<a id="it-dev"></a>

### Sviluppo, check e test

```bash
# Typecheck, test unitari e build frontend
npx tsc --noEmit
npm test
npm run build

# Verifica backend Rust, clippy e suite test automatici
cargo check --manifest-path src-tauri/Cargo.toml --all-targets
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml

# Check con feature complete (SQLite bundled, keyring nativo, Tokio)
cargo check --manifest-path src-tauri/Cargo.toml --features full
```

<a id="it-security"></a>

### Sicurezza e privacy

- **Nessun segreto in chiaro:** le API key vivono solo nel keyring OS (Secret Service su Linux, Windows Credential Manager su Windows; service `roomie`) e non vengono mai salvate in `config.toml`, `roomie.db`, log o restituite al frontend React.
- **Isolamento DB OpenCode:** `opencode acp` viene avviato con `OPENCODE_DB` assoluto dedicato (`opencode-roomie.db`), mantenendo condivisi configurazione globale e `auth.json`.
- **Privacy:** clipboard e titolo finestra attiva non vengono mai letti né inviati automaticamente; la cattura schermo `roomie-screen` è strettamente opt-in per singola chat e disattivata di default.
- **Contenimento `fs/write_text_file`:** le scritture dentro la `cwd` della sessione vengono eseguite subito; le scritture fuori dalla `cwd` (inclusi symlink o traversal `..`) richiedono conferma esplicita dell'utente (*Consenti una volta*, *Consenti sempre* per quella directory o *Nega*) in modalità `Ask` e `Auto-Edit`, mentre `Full-Auto` le auto-approva.
- **Bridge MCP protetti:** `roomie-screen` e `roomie-skills` ascoltano solo su loopback con token effimero, validazione anti-traversal (`canonicalize` + `starts_with`) e limite di 512 KB sui file letti/scritti dalle skill.
- **Modello di fiducia ACP v1:** ACP v1 è un protocollo cooperativo, non una sandbox OS. La modalità `Full-Auto` mostra sempre un indicatore ad alta visibilità nell'header del drawer aperto e bagliore corallo-arancio sulla mascotte, e sull'handle collassato durante gli stati attivi o al passaggio del mouse.

<a id="it-paths"></a>

### Percorsi runtime

| Risorsa | Linux | Windows |
| --- | --- | --- |
| Config `roomie` | `~/.config/roomie/config.toml` | `%APPDATA%\roomie\config.toml` |
| Skills utente | `~/.config/roomie/skills/` | `%APPDATA%\roomie\skills\` |
| Mascotte custom | `~/.config/roomie/mascots/` | `%APPDATA%\roomie\mascots\` |
| DB metadati e storico `roomie` (SQLite FTS5) | `~/.local/share/roomie/roomie.db` | `%LOCALAPPDATA%\roomie\roomie.db` |
| Storico legacy (migrato in `.migrated.bak`) | `~/.local/share/roomie/history.json` | `%LOCALAPPDATA%\roomie\history.json` |
| DB isolato OpenCode | `~/.local/share/roomie/opencode-roomie.db` | `%LOCALAPPDATA%\roomie\opencode-roomie.db` |
| `whisper.cpp` e modelli GGML gestiti | `~/.local/share/roomie/whisper/` | `%LOCALAPPDATA%\roomie\whisper\` |
| Config/auth OpenCode condivisi | `~/.config/opencode/` + `~/.local/share/opencode/auth.json` | `%USERPROFILE%\.config\opencode\` |
| Keyring OS (`service`) | `roomie` (Secret Service) | `roomie` (Windows Credential Manager) |
| Variabili ambiente interne | Prefisso `ROOMIE_*` | Prefisso `ROOMIE_*` |

<a id="it-docs"></a>

### Documentazione

- [SPECS.md](SPECS.md) — specifiche tecniche e funzionali v1.0
- [AGENTS.md](AGENTS.md) — architettura, vincoli e istruzioni operative per gli agenti di sviluppo
- [CONTRIBUTING.md](CONTRIBUTING.md) — setup, controlli e linee guida per le pull request
- [SECURITY.md](SECURITY.md) — segnalazione vulnerabilità e modello di sicurezza
- [CHANGELOG.md](CHANGELOG.md) — registro modifiche del progetto

<a id="it-license"></a>

### Licenza

Rilasciato sotto [Licenza MIT](LICENSE).
