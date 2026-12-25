# TODO — roomie

Backlog di miglioramenti, roadmap delle prossime feature e attività completate dopo la revisione tecnica del progetto.

## Roadmap — Prossime feature

### Quick Win (fondamenta già presenti)
- [ ] **Guardiano anti-segreti pre-invio nel composer** (`src/lib/security.ts`, `src-tauri/src/context/mod.rs`, `src/App.tsx`): collegare `scanSecretsLocal` / `redactSecrets` (estendendo pattern + euristica contesto/entropia per `.env`, Bearer, DB URL, token comuni) con banner inline *Oscura e invia (`[REDACTED]`)* / *Invia comunque* / *Annulla*.
- [ ] **Cattura regione schermo manuale dal composer** (`src-tauri/src/platform/`, `src-tauri/src/commands/`, `src/lib/ipc.ts`, `src/App.tsx`): esporre `capture_region_png_base64` come comando IPC e aggiungere il pulsante **Cattura area** nella toolbar del composer per allegare ritagli come immagini.
- [ ] **Selettore rapido `cwd` con directory recenti e fissate** (`src-tauri/src/storage/db.rs`, `src-tauri/src/commands/context.rs`, `src/components/WorkspaceSidebar.tsx`): popolare e leggere `recent_cwds` (con supporto `pinned`) e trasformare la pillola `cwd` in un popover con progetti recenti/preferiti + file picker OS.
- [ ] **UI per gestire Adapter ACP v1 custom a caldo** (`src-tauri/src/acp/manager.rs`, `src-tauri/src/commands/settings.rs`, `src/components/settings/HarnessesSettings.tsx`): aggiungere CRUD live in Impostazioni → Agenti per `custom_adapters` (comando, argomenti, `env` con `{env:VAR}`, `resumeTemplate`) senza modificare `config.toml` a mano.
- [ ] **"Apri nell'IDE" e "Copia diff" nei diff inline** (`src/components/MessageItem.tsx`, `src/lib/ipc.ts`): collegare `UnifiedDiffView` a `ipc.openInIde(cwd, file, line)` sulla riga del primo hunk e aggiungere il pulsante per copiare il diff.
- [ ] **Login guidato (`terminal-auth`) e fallback esplicito OpenCode** (`src/components/settings/HarnessesSettings.tsx`, `src/hooks/useAcpSessions.ts`, `src-tauri/src/commands/`): pulsante **Accedi nel terminale** quando un harness è in `auth_required` con re-`initialize` automatico, più azione esplicita e reversibile quando `bootstrapCheck.fallbackAvailable` segnala che `OPENCODE_CONFIG_CONTENT` è ignorato.

### Produttività e UX
- [ ] **Coda messaggi durante turno attivo (Prompt Queue)** (`src/hooks/useAcpSessions.ts`, `src/App.tsx`): accodare prompt di follow-up mentre un turno è in corso (chip modificabili/eliminabili sopra il composer) con invio automatico su `PromptCompleted`.
- [ ] **Preset preferiti (`harness + modello + reasoning`) e Command Palette (`Ctrl+Shift+P`)** (`src/types/providers.ts`, `src/App.tsx`): scorciatoie a 1 click per combinazioni frequenti e palette comandi tastiera per saltare tra chat, preset, `cwd`, skill e azioni.
- [ ] **Fork conversazione (`session/fork`) ed Export Markdown** (`src-tauri/src/acp/`, `src/hooks/useAcpSessions.ts`, `src/components/WorkspaceSidebar.tsx`): diramare una sessione ACP sugli harness che annunciano `session.fork` ed esportare/copiare una chat in Markdown.
- [ ] **Organizzazione cronologia avanzata in `WorkspaceSidebar`** (`src/components/WorkspaceSidebar.tsx`, `src-tauri/src/storage/db.rs`): chat fissate in alto (*Pin*), gruppi temporali completi (*Oggi*, *Ieri*, *Ultimi 7 giorni*, *Più vecchie*) e filtri rapidi per harness o `cwd`.
- [ ] **Libreria di Prompt Snippet / comandi `/` personalizzati** (`src-tauri/src/storage/mod.rs`, `src/components/SettingsPanel.tsx`, `src/App.tsx`): template utente richiamabili con `/` o dalle card di avvio rapido nello stato vuoto.
- [ ] **Deep-link dalle notifiche OS alla sessione corretta** (`src-tauri/src/notifications.rs`, `src-tauri/src/lib.rs`, `src/App.tsx`): il click sulla notifica apre il drawer direttamente sulla chat che ha completato o richiesto un permesso.

### Sicurezza, trasparenza e controllo operativo
- [ ] **Regole permessi persistenti e gestione allowlist** (`src-tauri/src/storage/db.rs`, `src-tauri/src/acp/client.rs`, `src/components/SettingsPanel.tsx`): persistere in `permission_rules` le scelte *Consenti sempre / Nega sempre* (inclusa allowlist directory per `fs/write_text_file`) con vista in Impostazioni per ispezionarle e revocarle.
- [ ] **Smoke test agentico read-only per Provider Remoti** (`src-tauri/src/providers/mod.rs`, `src/components/settings/ProvidersSettings.tsx`): pulsante **Test agentico** per verificare il tool calling read-only sui modelli API custom.
- [ ] **Badge branch Git sulla `cwd` e telemetria di turno** (`src-tauri/src/context/mod.rs`, `src/components/WorkspaceSidebar.tsx`, `src/components/MessageItem.tsx`): indicatore passivo del branch Git corrente (e stato dirty) nella pillola `cwd`, più riepilogo compatto a fine turno (durata, numero tool call e uso contesto/token quando esposto dall'harness).

## Completati

### Sicurezza e privacy
- [x] **Conferma/allowlist per `fs/write_text_file`** (`src-tauri/src/acp/client.rs`, `src-tauri/tests/mock_acp_server/main.rs`, `src-tauri/tests/acp_invariants.rs`): aggiunto tracciamento della `cwd` di sessione, verifica `is_path_within_cwd` (symlink/traversal-safe), richiesta asincrona `PermissionRequested` (`kind: "external_write"`) per scritture fuori `cwd` con *Consenti una volta*, *Consenti sempre* (allowlist per directory, esclusa la root del filesystem) e *Nega* (`-32003`), più test unitari e di integrazione.

### Architettura e manutenibilità
- [x] **Refactor modulare di `App.tsx` e `SettingsPanel.tsx`** (`src/App.tsx`, `src/hooks/`, `src/components/SettingsPanel.tsx`, `src/components/settings/`): estratti gli hook `useAcpSessions`, `useDrawerLifecycle`, `useContextMenu` e `useModalFocusTrap`, le utility pure (`src/lib/history.ts`, `src/lib/commandArgs.ts`, `src/lib/mascotValidation.ts`) e i sotto-componenti per ciascuna tab Impostazioni (`GeneralSettings`, `HarnessesSettings`, `ProvidersSettings`, `McpSettings`, `SkillsSettings`, `MascotSettings`, `SettingsPrimitives`).

### Piattaforma e parità OS
- [x] **Rilevazione fullscreen nativa su KWin / Wayland e parità Windows** (`src-tauri/src/platform/linux.rs`, `src-tauri/src/platform/windows.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/drawer/mod.rs`, `src/App.tsx`): implementato probe D-Bus KWin 6 (con fallback Hyprland/Sway/X11), monitor in background con `drawer://state` e implementazioni Win32 native in `windows.rs` (resta pendente la compilazione/verifica runtime su host Windows).
- [x] **Completare le feature v1 non ancora cablate end-to-end** (`src-tauri/src/stt/`, `src-tauri/src/platform/`, `src-tauri/src/lib.rs`, `src/components/SettingsPanel.tsx`, `src/App.tsx`): cablate hotkey globale di sistema (XDG GlobalShortcuts portal / X11 / Win32), system tray (`ksni` / Windows tray), autostart silenzioso al login (`--autostart`) e trascrizione vocale push-to-talk (STT pre-prompt); resta pendente la verifica runtime/build su host Windows.

### Performance e UX / Accessibilità
- [x] **Code-splitting frontend** (`src/App.tsx`, `src/components/MessageItem.tsx`, `src/components/SettingsPanel.tsx`, `vite.config.ts`): caricati con `React.lazy()` + `Suspense` `SettingsPanel`, le modali e `RichMessageContent`, con `manualChunks` per `react-vendor`, `markdown-vendor` e `icons` (nessun chunk > 500 kB, `index.js` ridotto da ~890 kB a ~207 kB).
- [x] **Focus trap e ripristino focus nelle modali** (`src/hooks/useModalFocusTrap.ts`, `src/components/*Modal.tsx`, `src/components/MessageAttachments.tsx`, `src/styles/overlays.css`): aggiunto focus trap da tastiera (`Tab`/`Shift+Tab`), gestione `Escape` tramite ref stabile e ripristino del focus al controllo precedente su tutte le 8 modali/dialog (incluso il lightbox immagini).

### Testing e documentazione
- [x] **Test unitari frontend con Vitest e CI GitHub Actions Linux + Windows** (`package.json`, `vitest.config.ts`, `src/lib/*.test.ts`, `.github/workflows/ci.yml`): aggiunte 6 suite Vitest (18 test) per `mascotEmotion`, `composerList`, `commandArgs`, `history`, `mascotValidation` e `security`, e workflow matrix CI `ubuntu-latest` + `windows-latest` (`tsc --noEmit`, `npm test`, `npm run build`, `cargo check --all-targets`, `cargo clippy -- -D warnings`, `cargo test`).
- [x] **Allineamento struttura repository in `README.md`** (`README.md`): aggiornate entrambe le sezioni (*English* e *Italiano*) con `src-tauri/src/mascot/`, `src-tauri/src/acp/mcp_http.rs`, le modali, `src/components/settings/`, `src/hooks/`, le utility/test in `src/lib/`, `.github/workflows/ci.yml`, `npm test`, contenimento `fs/write_text_file` e stato reale di `src-tauri/src/stt/`.
