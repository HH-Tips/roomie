# TODO — roomie

Backlog di miglioramenti e attività rimandate dopo la revisione tecnica del progetto.

## Sicurezza e privacy
- [ ] **Conferma/allowlist per `fs/write_text_file`** (`src-tauri/src/acp/client.rs`): valutare un controllo di contenimento sulla `cwd` della sessione (o una richiesta di conferma utente dedicata) prima di scrivere file su disco tramite il metodo ACP `fs/write_text_file`.

## Architettura e manutenibilità
- [ ] **Refactor modulare di `App.tsx` e `SettingsPanel.tsx`** (`src/App.tsx`, `src/components/SettingsPanel.tsx`): estrarre hook dedicati (`useAcpSessions`, `useDrawerLifecycle`, `useContextMenu`) e sotto-componenti per ciascuna tab Impostazioni (`GeneralSettings`, `HarnessesSettings`, `ProvidersSettings`, `McpSettings`, `SkillsSettings`, `MascotSettings`).

## Piattaforma e parità OS
- [x] **Rilevazione fullscreen nativa su KWin / Wayland e parità Windows** (`src-tauri/src/platform/linux.rs`, `src-tauri/src/platform/windows.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/drawer/mod.rs`, `src/App.tsx`): implementato probe D-Bus KWin 6 (con fallback Hyprland/Sway/X11), monitor in background con `drawer://state` e implementazioni Win32 native in `windows.rs` (resta pendente la compilazione/verifica runtime su host Windows).
- [x] **Completare le feature v1 non ancora cablate end-to-end** (`src-tauri/src/stt/`, `src-tauri/src/platform/`, `src-tauri/src/lib.rs`, `src/components/SettingsPanel.tsx`, `src/App.tsx`): cablate hotkey globale di sistema (XDG GlobalShortcuts portal / X11 / Win32), system tray (`ksni` / Windows tray), autostart silenzioso al login (`--autostart`) e trascrizione vocale push-to-talk (STT pre-prompt); resta pendente la verifica runtime/build su host Windows.

## Performance e UX / Accessibilità
- [ ] **Code-splitting frontend** (`src/App.tsx`, `vite.config.ts`): caricare con `React.lazy()` `SettingsPanel`, le modali e il parser Markdown per ridurre il bundle JS iniziale (> 500 kB).
- [ ] **Focus trap e ripristino focus nelle modali** (`src/components/*Modal.tsx`): aggiungere focus trap da tastiera (`Tab`/`Shift+Tab`) e ripristino del focus al controllo trigger precedente alla chiusura di tutte le modali.

## Testing e documentazione
- [ ] **Test unitari frontend con Vitest e CI GitHub Actions Linux + Windows** (`package.json`, `.github/workflows/`): aggiungere test unitari per utility/validatori frontend (`mascotEmotion`, `composerList`, `parseCommandArgs`, `sanitizeHistoryForPersistence`, validazione `MascotEditModal`) e una matrix CI Linux + Windows (`cargo check --all-targets`, `cargo test`, `npx tsc --noEmit`, `npm run build`).
- [ ] **Allineamento struttura repository in `README.md`** (`README.md`): aggiornare la sezione *Repository structure* elencando `src-tauri/src/mascot/`, `src-tauri/src/acp/mcp_http.rs`, `src/components/MascotEditModal.tsx`, `src/components/MascotDeleteModal.tsx`, `src/components/McpDeleteModal.tsx`, `src/components/McpSaveModal.tsx`.
