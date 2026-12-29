# roomie — Technical & Functional Specifications (SRS v1.0)

> **Status:** Draft v1.0 (Consolidated)  
> **Date:** December 2026  
> **Target Platforms:** Linux (Wayland / KDE Plasma 6 primary, X11 fallback) & Windows 10/11  
> **Core Stack:** Tauri v2 (Rust backend + React / TypeScript frontend) + ACP v1

---

## 1. Scope, Goals & Boundaries (v1)

**roomie** is a resident desktop AI assistant exposed as an auto-hiding top-edge drawer. It provides immediate, low-friction access to multiple agentic harnesses and custom API models without leaving the user's current workflow.

### Core Goals (v1)
* **Pluggable Orchestration via ACP v1:** A single frontend drives both native external agentic harnesses and custom API models over the Agent Client Protocol (ACP v1, JSON-RPC over stdio).
* **Strict Runtime Separation:**
  * **Track A — Native External Harnesses:** Each harness executes its own agent loop, authentication, tool execution, permissions, and model/mode selectors.
  * **Track B — Custom API Models:** Models added via OpenAI-compatible or Anthropic-compatible APIs (or local servers like Ollama, LM Studio, Strata) are automatically served through **OpenCode (`opencode acp`)** as the underlying harness, inheriting shell, file editing, search, diagnostics, and MCP server support.
* **Essential Harness Priority Order (v1):**
  1. **OpenCode** (`opencode acp`) — Primary engine & host for custom API models
  2. **Antigravity CLI** (`agy acp`)
  3. **Codex** (ACP adapter / `codex-acp` or native ACP entrypoint)
  4. **Claude Code** (`claude-agent-acp`)
* **Non-intrusive Resident UX:** Collapsed to a minimal top-edge handle when idle; expandable via hover or global hotkey; supports parallel persistent sessions, inline diffs/tool approvals, multimodal inputs (files, screenshots, push-to-talk STT), and clean handoff to an external terminal or IDE.

### Out of Scope (v1)
* **Other Harnesses (e.g., DeepSeek Harness `dsh`):** Deferred to post-v1 releases via ad-hoc adapters.
* **Built-in OS Sandboxing:** The widget does not bundle containers or VMs to isolate agent shell commands (see Section 6).
* **ACP v2:** ACP v2 is currently in Preview and not yet frozen; v1 targets stable **ACP v1**.

---

## 2. System Architecture

The application uses **Tauri v2** with a single main Rust backend process supervising child ACP subprocesses and communicating with a React/TypeScript frontend via Tauri IPC.

| Layer | Responsibilities | Primary Technologies / Crates |
| --- | --- | --- |
| **Desktop Shell & Window** | Top-edge overlay drawer, minimal handle, exclusion from tiling WMs and taskbar, fullscreen suppression | Tauri v2; Linux Wayland: `gtk-layer-shell` (`zwlr_layer_shell_v1`); Windows: topmost + `SHQueryUserNotificationState` |
| **OS Integration** | Global hotkey, system tray, autostart, native notifications, clipboard, region screenshot, OS keyring | `tauri-plugin-autostart`, `tauri-plugin-notification`, `tauri-plugin-clipboard-manager`, `tauri-plugin-global-shortcut` (Windows/X11), `ashpd` (Wayland portals), `ksni` (Linux tray), `keyring` (Secret Service / Windows Credential Manager) |
| **ACP Client & Process Manager** | Subprocess spawn/supervision, JSON-RPC over stdio, capability gating, session multiplexing | Official `agent-client-protocol` Rust crate |
| **STT Module (Local/API)** | Push-to-talk audio capture and transcription to text prior to ACP prompt submission | Pluggable pipeline (local Whisper engine or OpenAI-compatible transcription API) |
| **Widget Local Storage** | UI preferences, pinned presets, custom model metadata (no plaintext secrets), session index & recent `cwd` | TOML/JSON config + dedicated app-local SQLite DB |

### ACP Layer Principles
* **Negotiation-first:** After spawning a subprocess, the backend performs `initialize` (protocol v1) and records `loadSession`, `sessionCapabilities` (`resume`, `list`, `close`, `delete`, `title`), and `authMethods`. The UI enables or hides actions strictly based on advertised capabilities.
* **Dynamic Config Selectors:** Model, mode, reasoning effort, and `speed` selectors are driven dynamically by `configOptions`, updated via `session/set_config_option`, and synchronized via `config_option_update`.
* **Delegated Authentication:** If an harness reports `auth_required` or exposes a login flow (e.g., `terminal-auth`), the widget presents a guided action to open the login command in a terminal or browser, then re-runs `initialize`.

---

## 3. Essential Harnesses (v1), OpenCode & Custom API Models

### 3.1 v1 Harness Matrix (in Priority Order)

| Priority | Harness | ACP Launch Command | Authentication | Specific Notes |
| :---: | --- | --- | --- | --- |
| **1** | **OpenCode** | `opencode acp` | Global providers / `opencode-login` / custom API keys from OS keyring | Runs a private per-process OpenCode server (no open network port), multi-session, exits cleanly on `stdin` EOF. Also hosts all custom API models. |
| **2** | **Antigravity CLI (`agy`)** | `agy acp` | Cached credentials from `agy login` / `agy acp --login` | Exposes models from the linked Google AI plan (e.g., Gemini Hydrogen/Neon/Carbon, Orchestrator, etc.). |
| **3** | **Codex** | `codex-acp` (or native `codex` ACP flag if present) | Native `codex` auth / OpenAI API key | Runs as an independent ACP subprocess using its own native loop, sandbox policies, and model/reasoning selectors. |
| **4** | **Claude Code** | `claude-agent-acp` (`@agentclientprotocol/claude-agent-acp`) | Native `claude` login or Anthropic API key | Official Node.js ACP adapter over Claude Agent SDK (used where native `--acp` flag is unavailable). |
| *Ext.* | *Post-v1 / Custom* | Any ACP v1-compatible `command + args + env` | Managed by harness | Deferred (e.g., DeepSeek Harness) or added manually via Settings. |

### 3.2 OpenCode SQLite Isolation (`OPENCODE_DB`)
To share global configuration, MCP servers, and existing authentication with terminal OpenCode while avoiding SQLite locking errors during concurrent use:
* The widget launches `opencode acp` with **`OPENCODE_DB`** set to a **dedicated absolute path**:
  * Linux: `~/.local/share/roomie/opencode-roomie.db`
  * Windows: `%LOCALAPPDATA%\roomie\opencode-roomie.db`
* Global config directories (`~/.config/opencode/` / `%USERPROFILE%\.config\opencode\`) and `auth.json` remain shared.
* *Trade-off:* Sessions created in the widget are isolated from terminal OpenCode history; terminal handoff explicitly passes `OPENCODE_DB` (see Section 5.6).

### 3.3 Custom API Models, OS Keyring & Pinned Favorites
* **Remote Provider Schema** (stored without plaintext secrets):
  * `id`, `display_name`, `protocol` (`openai-compatible` | `anthropic-compatible`)
  * `base_url` (validated: `/v1` suffix for Anthropic-compatible without `/messages`; typically `/v1` for OpenAI-compatible)
  * `models[]` (`id`, `label`, `context_limit`, `supports_images`, `pinned`, `enabled`) — auto-imported from `GET <base_url>/models` on save by default (with optional manual fallback and per-model enable/disable filtering)
  * `secret_ref` (API key stored exclusively in the OS keyring via `keyring`, never written to disk or logs)
* **Runtime Injection & Compatibility Guardrail:**
  * Primary strategy: serialize enabled remote providers into **`OPENCODE_CONFIG_CONTENT`** (with `limit`, `attachment`, and `modalities`), passing API keys via ephemeral child-process environment variables using `{env:VAR_NAME}`, and immediately refreshing `opencode acp` on change.
  * **Bootstrap Verification:** On spawn, the widget verifies that injected providers appear in OpenCode's ACP `configOptions` / model list. If a specific OpenCode build ignores `OPENCODE_CONFIG_CONTENT`, the widget warns the user and offers an explicit, reversible fallback (a delimited managed block in the global config using `{env:...}` placeholders only).
* **Tool-Calling Smoke Test:** Optional **"Test Agentic"** button for custom/local models that executes a read-only tool call test to verify reliable function calling.
* **Local Auto-Discovery (Optional):** Non-blocking short-timeout probe for known local endpoints (e.g., Ollama on `127.0.0.1:11434`, LM Studio, Strata).
* **Pinned Favorites:** Frequently used `harness + model (+ reasoning/mode)` presets appear at the top of the quick switcher with text filtering for all remaining models.

---

## 4. Drawer UX, Geometry & Desktop Integration

### 4.1 Geometry & States
* **Shape:** Centered top-edge drawer (*notch*).
  * Default width: **65% of monitor width** (configurable 35%–70%, min 640 px).
  * Default height: **50%–60% of monitor height**, drag-resizable from bottom edge and persisted.
* **Collapsed Handle:** Subtle **4–6 px** bar (140–220 px wide, centered) displaying compact status indicators:
  * *Idle:* translucent / minimal
  * *Running:* subtle pulse
  * *Awaiting Approval:* amber/red badge with pending count
  * *Completed / Unread:* notification dot

### 4.2 Interaction State Machine
1. **Open:** pointer resting inside the centered top-edge handle zone (`500 ms` default dwell delay, reset on pointer movement) OR **global hotkey** (toggles open/closed and focuses composer input).
2. **Keep Open:** Stays open while cursor is inside the drawer, **Pin** is active, or during drag-and-drop, active PTT recording, open dropdown menus, or confirmation/auth dialogs.
3. **Auto-Collapse:** `mouseleave` starts a hysteresis timer (**350 ms default**, configurable 150–1000 ms). Re-entering cancels the timer.
4. **Background Alerts:** Permission requests do **not** steal focus or force the drawer open; they update the handle badge and trigger an OS notification.

### 4.3 Desktop Integration Matrix

| Feature | Linux (Wayland / KDE Plasma 6) | Windows 10 / 11 |
| --- | --- | --- |
| **Top-Edge Overlay (No Tiling)** | Created with `.visible(false)` and attached to `gtk-layer-shell` (`TOP` layer, `TOP` anchor, excluded from tiling WMs like Kröhnkite) before `show()`. | `alwaysOnTop` (`HWND_TOPMOST`), borderless, `skipTaskbar` / `WS_EX_TOOLWINDOW`. |
| **Global Hotkey** | `org.freedesktop.portal.GlobalShortcuts` via `ashpd` (X11 fallback via `tauri-plugin-global-shortcut`). | Native `tauri-plugin-global-shortcut`. |
| **Fullscreen Suppress** | Modular `FullscreenProbe`: KWin/Plasma D-Bus/script backend + manual tray fallback on other Wayland compositors. | Lightweight polling (~1 Hz) of `SHQueryUserNotificationState` (`QUNS_BUSY`, `QUNS_RUNNING_D3D_FULL_SCREEN`, `QUNS_PRESENTATION_MODE`). |
| **Region Screenshot** | `org.freedesktop.portal.Screenshot` via `ashpd`. | Native Windows region capture overlay. |
| **Clipboard Image Paste** | `tauri-plugin-clipboard-manager` + `wl-paste` fallback where `data-control` is unavailable. | Native `tauri-plugin-clipboard-manager`. |

---

## 5. Workspace, Multimodal Inputs & Handoff

### 5.1 Working Directory (`cwd`)
* **Default:** `$HOME` (Linux) / `%USERPROFILE%` (Windows), overridable in Settings.
* **Temporary Chats:** Temporary chats default to a dedicated managed subdirectory under the OS temp folder (`<temp>/roomie-temp/chat-<id>`). Their history is stored separately in `<temp>/roomie-temp/history.json` and remains available as long as each chat's tmp folder exists (automatically pruned if the folder disappears, or on explicit Discard/Clear). Unused empty temp folders are cleaned up on app exit.
* **Quick Picker:** Header selector with recent and pinned directories.
* **ACP Constraint:** `cwd` is always validated and passed as an **absolute path**.

### 5.2 File Attachments & `@path`
* Drag-and-drop onto the composer and async **`@path` autocomplete** scoped to active `cwd` (respecting `.gitignore` with depth/count limits).
* Mapped to ACP `resource` or `resource_link` (`file://` URI) content blocks.

### 5.3 Images & Region Screenshot
* `Ctrl+V` clipboard image paste and **Capture Region** button attach removable thumbnails in the composer.
* Sent as ACP `image` blocks (base64 + `mimeType`) when supported by the target model; otherwise the UI warns before submission.

### 5.4 Voice Input / Push-to-Talk (STT)
* Because some ACP harnesses ignore `audio` blocks in prompts, **transcription happens inside the widget before `session/prompt`**.
* Holding the PTT button/shortcut records PCM audio, transcribes via the configured STT backend (local `whisper.cpp` or remote OpenAI-compatible API), and inserts editable text into the composer.
* For local `whisper.cpp`, `roomie` checks `PATH` (`whisper-cli` / `whisper-cpp`) and its managed runtime directory (`~/.local/share/roomie/whisper/` on Linux, `%LOCALAPPDATA%\roomie\whisper\` on Windows), supports in-app download of official `whisper.cpp` releases and GGML models with progress/cancellation, and lets users choose the model, memory/compute placement (**RAM (CPU)** with `-ng` vs **VRAM (GPU)**), and CPU **threads** (`-t N`).

### 5.5 Slash Commands, Diff/Tool Viewer & Parallel Sessions
* **Slash Commands:** Populated dynamically from ACP `available_commands_update`.
* **Inline Viewer:**
  * Streaming Markdown output + retry/compaction status indicators.
  * Collapsible **tool call** cards (command, output, status).
  * Compact **unified/inline diff viewer** for file edits.
  * Inline **`session/request_permission`** banner (*Allow*, *Allow Always*, *Deny*, *Deny Always*) + **Stop** button (`session/cancel`).
* **Parallel Persistent Sessions:** Compact tab/switcher bar for running concurrent sessions across different harnesses/models (one active prompt per session; additional messages queued locally).

### 5.6 External Terminal / IDE Handoff
Each active session exposes an **"Open in..."** menu:
* **External Terminal:** Closes the ACP session cleanly (`session/close`) to avoid write conflicts, then opens the configured terminal at `cwd` with the adapter's resume command (e.g., `OPENCODE_DB="<widget_db>" opencode --session <sessionId>` for OpenCode; adapter-defined resume CLI for `agy`, `codex`, and `claude`).
* **External IDE:** Opens the session `cwd` (and optionally the selected diff file/line) in the configured editor.

### 5.7 Cross-Harness Orchestrator Mode
An opt-in meta-harness (`orchestrator`) enabled from **Settings → Agents** pairs an **Orchestrator** `(harness, model, reasoning)` with an **Executor** `(harness, model, reasoning)` (same or different ACP v1 harness):
* **Shared permission profile:** Both roles share the single global `PermissionProfile` (`Ask` / `Auto-Edit` / `Full-Auto`); separate per-role profiles are not exposed.
* **Instant-return MCP bridge (`roomie-orchestrator`):** A loopback MCP server protected by an ephemeral bearer token exposes `submit_execution_plan({ summary, plan, verification? })`, returning immediately so long executor runs never hit harness MCP timeouts. The tool rejects calls outside active orchestrator planning/review turns (guarding shared OpenCode MCP config). A fenced ```` ```roomie-plan ```` block fallback is also supported.
* **In-chat `Plan` / `Build` modes:**
  * **`Plan`:** Pauses after planning and displays an inline proposal card with **Approve & Build** and **Reject** before invoking the executor.
  * **`Build`:** Auto-approves the submitted plan and dispatches immediately to the executor.
* **Automatic review loop:** After each executor turn, the orchestrator receives a compact review report (executor output + captured tool calls/diffs) and can submit a follow-up plan (up to `max_iterations`, default `5`, range `1..=10`) or conclude with a final summary.
* **Sidebar & timeline UX:** Appears as a pill in the harness switcher with a gear button opening the configuration modal; messages carry distinct **Orchestrator** / **Executor** role badges and phase tags.

---

## 6. Security, Privacy & Permissions

### 6.1 ACP Trust Model
* ACP v1 is a **cooperative protocol**, not an OS sandbox. Harness subprocesses run with the current user's privileges and `session/request_permission` is advisory.
* **Mitigations:**
  1. **Per-Harness/Model Permission Profiles:** Quick 3-level selector (`Ask` / `Auto-Edit` / `Full-Auto`) mapped to native harness modes where available and client-side permission responses.
  2. **High-Visibility Indicator:** Sessions in `Full-Auto` display a persistent warning indicator in the open drawer header (status dot and permission badge). On the collapsed handle, the indicator is shown during active states or on top-edge hover and auto-hides while `idle` (no persistent bar is required on screen). The mascot itself remains visually identical across permission profiles.
  3. **Trusted Adapters & Secret Hygiene:** Controlled adapter command configuration; API keys live only in the OS keyring and are never exposed to the React frontend or logs.

### 6.2 Privacy & Secret Hygiene
* The widget does **not** automatically read or attach clipboard contents or active window titles.
* Secret-scanning helpers remain available for local safety checks before sharing sensitive text.

---

## 7. Operational & Non-Functional Requirements

* **System Tray:** Always accessible with *Show/Hide*, *Pin*, *Pause Hover*, *Harness Status*, *Settings*, *Restart Adapters*, and *Quit*.
* **Autostart on Login:** Configurable (enabled on initial setup via `tauri-plugin-autostart`), starting silently collapsed.
* **Native OS Notifications:** Sent only when the drawer is collapsed or unfocused for *task completed*, *task failed / auth error*, and *permission requested*. Clicking opens the drawer directly on the relevant session.
* **Resilience & Lifecycle:** A crashed adapter marks only its sessions as *Disconnected* with a *Reconnect / Resume* action. On app exit, the backend sends `session/close` and closes `stdin` before timeout-based termination.
* **Performance:** Smooth open/close transition (< 160 ms target); lazy adapter spawning (started only on first use or preset selection, optional idle shutdown).
* **Theming:** System-synced light/dark theme and configurable monospace font for diffs/shell output.

---

## 8. Acceptance Criteria (MVP v1) & Milestones

### Acceptance Criteria
- [ ] Launches silently at login into a top-edge handle without tiling or taskbar clutter on Linux (KDE Plasma 6 / Wayland) and Windows *(autostart `--autostart` implemented; live Windows host & fresh-login check pending)*.
- [x] Hover open, delayed auto-collapse, **Pin**, and **Global Hotkey** operate reliably (XDG `GlobalShortcuts` portal / X11 / Win32 implemented; pending Windows host runtime verification).
- [x] Hover auto-open is suppressed during fullscreen apps/games (KWin 6 D-Bus + Hyprland/Sway/X11 backends on Linux; Windows Win32 `SHQueryUserNotificationState` + borderless check implemented, pending Windows host runtime verification).
- [ ] Concurrent sessions run across all 4 essential harnesses (`opencode`, `agy`, `codex`, `claude-agent-acp`) and custom OpenAI/Anthropic-compatible models hosted on `opencode acp` *(all adapters implemented; live end-to-end test across all 4 real CLIs/API keys pending)*.
- [x] Running the widget alongside terminal `opencode` produces zero SQLite lock errors (`OPENCODE_DB` isolation to `opencode-roomie.db`, covered by integration tests).
- [x] Custom API keys are stored exclusively in the OS keyring and never appear in plaintext configs or logs (verified in code/tests; ephemeral `{env:VAR_NAME}` injection).
- [x] Drag-and-drop files, `.gitignore`-aware `@path`, clipboard image paste, region screenshot (Linux CLI + native Windows WinForms overlay), pre-submit image capability warning, and push-to-talk STT (`Alt+M` / hold-to-talk / click-toggle) work end-to-end *(pending Windows host runtime verification)*.
- [x] Dynamic slash commands, inline diff/tool viewers, retry/compaction status indicators, and `session/request_permission` banners are implemented and tested via `mock_acp_server` *(live verification across all 4 external CLIs pending)*.
- [x] Background task completion, task failed / auth errors, and permission requests update the handle badge (including unread dot) and dispatch clickable OS notifications (Linux click deep-link active; Windows click handler pending runtime check).
- [x] External terminal handoff cleanly closes the ACP session (`session/close`) and resumes the CLI in the matching `cwd` and `sessionId` (passing `OPENCODE_DB` for OpenCode).

### Recommended Milestones
1. **M1 — Shell Drawer & OS Overlay:** Tauri v2 top-edge window (`gtk-layer-shell` + Windows topmost), hover/delay/pin/hotkey, tray, autostart, fullscreen suppression.
2. **M2 — ACP Core & OpenCode (`#1`):** Rust `agent-client-protocol` client, parallel sessions, `opencode acp` with `OPENCODE_DB` isolation, OS keyring & `OPENCODE_CONFIG_CONTENT` injection (+ bootstrap verification), inline diff/tool/permission viewer.
3. **M3 — Essential External Harnesses (`#2–#4`) & Handoff:** `agy acp`, `codex` ACP adapter, `claude-agent-acp`, dynamic `configOptions`, pinned favorites, `Ask`/`Auto-Edit`/`Full-Auto` profiles, OS notifications, terminal/IDE handoff.
4. **M4 — Multimodal Inputs:** `@path` & drag-drop, images & region screenshot, push-to-talk STT, slash commands.
5. **Post-v1 (v1.x):** Ad-hoc adapters for additional harnesses (e.g., DeepSeek Harness), ACP v2 evaluation once frozen, optional session history sync between widget and terminal OpenCode.