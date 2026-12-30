# Contributing to roomie

Thank you for your interest in contributing to **roomie**!

## Getting Started

### Prerequisites

- **Node.js** ≥ 18 and `npm`
- **Rust** (`rustup`, `cargo`, `rustc` ≥ 1.77)
- **System dependencies:**
  - **Linux (Wayland / X11):** `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libsecret-1-dev`, `libayatana-appindicator3-dev`, plus optional `libgtk-layer-shell0` (non-KDE Wayland compositors). See [README.md](README.md) for distro-specific commands.
  - **Windows 10/11:** Microsoft Edge WebView2 Runtime and Visual Studio Build Tools (*Desktop development with C++*).
- **Optional:** at least one ACP v1 harness (e.g., OpenCode `opencode acp`) for manual end-to-end testing.

### Setup & Local Development

```bash
git clone https://github.com/HH-Tips/roomie.git
cd roomie
npm install
npm run tauri dev
```

*(Running `npm run dev` alone launches the Vite UI without the Tauri backend.)*

## Architecture & Boundaries

Before making structural changes, review [AGENTS.md](AGENTS.md) and [SPECS.md](SPECS.md). Keep these core boundaries intact:

- **`src-tauri/src/platform/`** — the only module allowed to call OS-specific APIs or use `#[cfg(target_os = "...")]`. Domain modules go through the traits in `src-tauri/src/platform/mod.rs`.
- **`src-tauri/src/commands/`** — thin `#[tauri::command]` handlers (input validation, delegation to domain modules, error mapping via `src-tauri/src/error.rs`). Avoid putting business logic here.
- **`src/lib/ipc.ts` & `src/types/`** — the single typed IPC boundary between React and Rust. Mirror payload types cleanly and avoid direct scattered Tauri calls in UI components.
- **No plaintext secrets** — never commit, log, store in config/SQLite, or return API keys to the frontend.

## Running Checks & Tests

Please run the relevant checks before opening a pull request:

```bash
# Frontend (typecheck, unit tests, production build)
npx tsc --noEmit
npm test
npm run build

# Backend Rust (check, strict clippy, tests)
cargo check --manifest-path src-tauri/Cargo.toml --all-targets
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml

# Optional: check with full native features (bundled SQLite, keyring, Tokio)
cargo check --manifest-path src-tauri/Cargo.toml --features full
```

### Testing Rules

- Automated backend protocol and lifecycle tests use **`src-tauri/tests/mock_acp_server/`** and temporary directories.
- Do not add tests that perform real network/API calls, touch the user's real OS keyring, or modify `~/.config/opencode/`.
- If you modify `src-tauri/src/platform/` or target-specific dependencies in `src-tauri/Cargo.toml`, note in your PR description whether you could compile/test both Linux and Windows (CI verifies both targets).

## Commit & Pull Request Guidelines

- Keep changes focused and minimal; avoid unrelated refactors or dead code.
- Use **Conventional Commits** (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, with optional scope such as `feat(acp): ...`).
- Update relevant documentation in the same PR:
  - **`README.md`** for setup, config, shortcuts, UX, or feature status changes
  - **`CHANGELOG.md`** under `## [Unreleased]` for user- or developer-visible changes
  - **`SPECS.md`** when requirements, runtime paths, or ACP contracts change
  - **`SECURITY.md`** when trust boundaries, supported versions, or security guarantees change
  - **`CONTRIBUTING.md`** when prerequisites, commands, or contribution workflows change

## Security

If you discover a security vulnerability, please follow the private reporting process in [SECURITY.md](SECURITY.md) instead of opening a public issue.
