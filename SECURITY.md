# Security Policy

## Supported Versions

Security fixes are applied to the latest minor series on `main`:

| Version | Supported |
| --- | --- |
| `0.2.x` (`main`) | Yes |
| `< 0.2.0` | No |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues or pull requests.

Instead, submit a private report via GitHub Security Advisories:

- **https://github.com/HH-Tips/roomie/security/advisories/new**

Please include as much of the following as you can:

- `roomie` version (or commit SHA)
- Operating system and desktop environment (e.g., Linux Wayland/KDE Plasma 6, X11, Windows 10/11)
- Affected component or harness (e.g., ACP client, MCP bridge, provider config, STT, frontend rendering)
- Clear reproduction steps or a minimal proof of concept
- Potential impact and any suggested mitigation

Initial triage is handled on a best-effort basis, targeting an acknowledgement within **7 days**.

## Security Model & Trust Boundaries

Understanding what `roomie` does — and does not — isolate is important when filing reports:

- **ACP v1 is a cooperative protocol, not an OS sandbox:** external coding agents run with your operating system user privileges. Permission profiles (`Ask`, `Auto-Edit`, `Full-Auto`) are *advisory* workflow controls, not kernel- or container-level isolation.
- **`Full-Auto` visibility:** when a session runs in `Full-Auto`, `roomie` always keeps a high-visibility indicator in the open drawer header, and surfaces it on the collapsed handle during active states or on hover.
- **Secrets & OS keyring:** API keys for remote providers are stored exclusively in the OS keyring (`Secret Service` on Linux, `Windows Credential Manager` on Windows; service name `roomie`). They are passed to child subprocesses only as ephemeral environment variables referenced with `{env:VAR_NAME}`, never persisted in plaintext in `config.toml`, `roomie.db`, or logs, and never returned to the React frontend.
- **`fs/write_text_file` containment:** writes inside the session `cwd` proceed immediately. Writes outside `cwd` (including symlink or `..` traversal attempts) require explicit user confirmation (*Allow once*, *Allow always* for that directory, or *Deny*) under `Ask` and `Auto-Edit`; `Full-Auto` auto-approves them.
- **Local MCP bridges:** built-in MCP servers (`roomie-screen`, `roomie-skills`, and orchestrator bridge) bind only to `127.0.0.1`, require ephemeral bearer tokens (revoked on session/adapter teardown), validate loopback `Host` headers, reject `Origin` headers, and enforce anti-traversal and size bounds.
- **Single-instance IPC:** on Linux, the single-instance lock uses `flock` (`O_NOFOLLOW | O_CLOEXEC`) and a `0o600` Unix domain socket inside a private `0o700` runtime directory, accepting activation requests only from the same effective UID (`SO_PEERCRED`) and sanitizing activation tokens; on Windows, it uses session-local `Local\` named mutex and event handles that are not inherited by child processes.
- **No automatic desktop context reads:** clipboard contents and active window titles are never read or sent automatically when opening the drawer. Screen capture (`roomie-screen`) is disabled by default and opt-in per chat.
- **OpenCode database isolation:** `opencode acp` is always started with a dedicated `OPENCODE_DB` path (`opencode-roomie.db`) while sharing global OpenCode config and `auth.json`.
- **Untrusted custom adapters:** custom ACP adapter commands configured by the user are not executed automatically unless explicitly added and enabled.
