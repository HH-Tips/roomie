# TODO — roomie

Backlog di miglioramenti e attività rimandate dopo la revisione tecnica del progetto.

## Sicurezza e privacy
- [x] **Conferma/allowlist per `fs/write_text_file`** (`src-tauri/src/acp/client.rs`, `src-tauri/tests/mock_acp_server/main.rs`, `src-tauri/tests/acp_invariants.rs`): aggiunto tracciamento della `cwd` di sessione, verifica `is_path_within_cwd` (symlink/traversal-safe), richiesta asincrona `PermissionRequested` (`kind: "external_write"`) per scritture fuori `cwd` con *Consenti una volta*, *Consenti sempre* (allowlist per directory, esclusa la root del filesystem) e *Nega* (`-32003`), più test unitari e di integrazione.

## Architettura e manutenibilità
- [x] **Refactor modulare di `App.tsx` e `SettingsPanel.tsx`** (`src/App.tsx`, `src/hooks/`, `src/components/SettingsPanel.tsx`, `src/components/settings/`): estratti gli hook `useAcpSessions`, `useDrawerLifecycle`, `useContextMenu` e `useModalFocusTrap`, le utility pure (`src/lib/history.ts`, `src/lib/commandArgs.ts`, `src/lib/mascotValidation.ts`) e i sotto-componenti per ciascuna tab Impostazioni (`GeneralSettings`, `HarnessesSettings`, `ProvidersSettings`, `McpSettings`, `SkillsSettings`, `MascotSettings`, `SettingsPrimitives`).

## Piattaforma e parità OS
- [x] **Rilevazione fullscreen nativa su KWin / Wayland e parità Windows** (`src-tauri/src/platform/linux.rs`, `src-tauri/src/platform/windows.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/drawer/mod.rs`, `src/App.tsx`): implementato probe D-Bus KWin 6 (con fallback Hyprland/Sway/X11), monitor in background con `drawer://state` e implementazioni Win32 native in `windows.rs` (resta pendente la compilazione/verifica runtime su host Windows).
- [x] **Completare le feature v1 non ancora cablate end-to-end** (`src-tauri/src/stt/`, `src-tauri/src/platform/`, `src-tauri/src/lib.rs`, `src/components/SettingsPanel.tsx`, `src/App.tsx`): cablate hotkey globale di sistema (XDG GlobalShortcuts portal / X11 / Win32), system tray (`ksni` / Windows tray), autostart silenzioso al login (`--autostart`) e trascrizione vocale push-to-talk (STT pre-prompt); resta pendente la verifica runtime/build su host Windows.

## Performance e UX / Accessibilità
- [x] **Code-splitting frontend** (`src/App.tsx`, `src/components/MessageItem.tsx`, `src/components/SettingsPanel.tsx`, `vite.config.ts`): caricati con `React.lazy()` + `Suspense` `SettingsPanel`, le modali e `RichMessageContent`, con `manualChunks` per `react-vendor`, `markdown-vendor` e `icons` (nessun chunk > 500 kB, `index.js` ridotto da ~890 kB a ~207 kB).
- [x] **Focus trap e ripristino focus nelle modali** (`src/hooks/useModalFocusTrap.ts`, `src/components/*Modal.tsx`, `src/components/MessageAttachments.tsx`, `src/styles/overlays.css`): aggiunto focus trap da tastiera (`Tab`/`Shift+Tab`), gestione `Escape` tramite ref stabile e ripristino del focus al controllo precedente su tutte le 8 modali/dialog (incluso il lightbox immagini).

## Testing e documentazione
- [x] **Test unitari frontend con Vitest e CI GitHub Actions Linux + Windows** (`package.json`, `vitest.config.ts`, `src/lib/*.test.ts`, `.github/workflows/ci.yml`): aggiunte 6 suite Vitest (18 test) per `mascotEmotion`, `composerList`, `commandArgs`, `history`, `mascotValidation` e `security`, e workflow matrix CI `ubuntu-latest` + `windows-latest` (`tsc --noEmit`, `npm test`, `npm run build`, `cargo check --all-targets`, `cargo clippy -- -D warnings`, `cargo test`).
- [x] **Allineamento struttura repository in `README.md`** (`README.md`): aggiornate entrambe le sezioni (*English* e *Italiano*) con `src-tauri/src/mascot/`, `src-tauri/src/acp/mcp_http.rs`, le modali, `src/components/settings/`, `src/hooks/`, le utility/test in `src/lib/`, `.github/workflows/ci.yml`, `npm test`, contenimento `fs/write_text_file` e stato reale di `src-tauri/src/stt/`.
