# AGENTS.md — roomie

Istruzioni operative per gli agenti che lavorano sul repository **roomie** (assistente AI residente su desktop in un drawer a scomparsa sul bordo superiore, dove gli agenti operano come "inquilini" sul sistema dell'utente).

## 1. Documenti di riferimento e fonte di verità

- Prima di modifiche architetturali, nuove feature o refactor trasversali, consulta **`SPECS.md`**, **`README.md`** e **`CHANGELOG.md`** (oltre a **`SECURITY.md`** e **`CONTRIBUTING.md`** quando le modifiche riguardano confini di sicurezza o flussi di sviluppo/contribuzione).
- Se in `SPECS.md` compaiono ancora riferimenti al nome provvisorio (`Desktop Agent Drawer`), prevale il nome ufficiale **`roomie`** (binario, directory runtime, service keyring `roomie`, prefisso variabili ambiente `ROOMIE_*`).
- Fai sempre fede ai file realmente presenti nel repo (`package.json`, `src-tauri/Cargo.toml`, lockfile, `src/`, `src-tauri/`) prima di assumere dipendenze, script o moduli già esistenti.

## 2. Architettura e confini del repository

Stack: **Tauri v2** (core Rust in `src-tauri/`) + frontend **React / TypeScript / Vite** (`src/`).
Piattaforme target: **Linux** (Wayland / KDE Plasma 6) e **Windows 10/11**.

Confini principali da rispettare:

- `src-tauri/src/platform/` — Unico punto che può chiamare API specifiche OS (`gtk-layer-shell`, `ashpd`, `ksni`, D-Bus KWin, `wl-paste`, Win32 / `SHQueryUserNotificationState`, capture nativo). Tutti i moduli di dominio (`drawer/`, `acp/`, `context/`, `providers/`, `handoff/`, `notifications.rs`) devono passare esclusivamente dai trait in `src-tauri/src/platform/mod.rs`.
- `src-tauri/src/acp/` — Wrapper `agent-client-protocol` (ACP v1, JSON-RPC su stdio), multiplexer sessioni, policy permessi e registry degli adapter.
- `src-tauri/src/acp/adapters/` — Implementazioni del trait `HarnessAdapter` (spawn spec, env effimere, flusso `auth`, comando CLI di resume per handoff).
- `src-tauri/src/providers/` — Registry dei modelli custom API (OpenAI-compatibili, Anthropic-compatibili, locali), accesso OS keyring, auto-discovery locale opzionale e test agentico read-only.
- `src-tauri/src/context/` — Validazione `cwd`, indexer `@path` (`.gitignore`-aware con limite), filtro anti-segreti.
- `src-tauri/src/stt/` — Cattura audio PCM push-to-talk e trascrizione prima dell'invio del prompt.
- `src-tauri/src/handoff/` — Chiusura pulita lato ACP (`session/close`) e avvio di terminale/IDE esterno.
- `src-tauri/src/storage/` — Gestione `config.toml` e SQLite del widget (`roomie.db`).
- `src-tauri/src/commands/` — Handler `#[tauri::command]` sottili: solo validazione input, delega ai moduli di dominio e mappatura errori (`src-tauri/src/error.rs`). Non mettere logica business nei command handler.
- `src-tauri/tests/` — Suite automatica con `mock_acp_server/` per testare ciclo di vita, permessi, crash recovery e bootstrap OpenCode senza API reali.
- `src/lib/ipc.ts` e `src/types/` — Unico punto di passaggio tipizzato per `invoke()` e `listen()` tra React e Rust. Non chiamare API Tauri sparse direttamente nei componenti UI se esiste il wrapper.

## 3. Harness v1 (ordine di priorità) e fuori scope

Protocollo contratto v1: **ACP v1** (JSON-RPC su stdio) tramite crate `agent-client-protocol`. Non migrare ad **ACP v2** finché la specifica non è stabile/congelata, salvo richiesta esplicita.

Ordine di priorità degli adapter in `src-tauri/src/acp/adapters/`:

1. **`opencode`** (`opencode acp`) — Harness primario **e** runtime sottostante automatico per tutti i modelli API custom o locali.
2. **`agy`** (`agy acp`) — Antigravity CLI.
3. **`codex`** — Adapter ACP v1 / manifest configurabile.
4. **`claude_code`** (`claude-agent-acp` / `@agentclientprotocol/claude-agent-acp`) — Claude Code.
5. **`custom`** — Qualsiasi adapter ACP v1 generico (`command + args + env`).

Fuori scope v1: **DeepSeek Harness (`dsh`)**. Non introdurre implementazioni ad hoc per `dsh` o altri harness extra se non esplicitamente richiesto.

## 4. Invarianti architetturali (non violare)

- **Due rami runtime distinti:** gli harness esterni mantengono il proprio loop agentico, autenticazione, tool e selettori; i modelli aggiunti via API custom passano automaticamente da `opencode acp`. Non reimplementare un loop agentico proprietario dentro `roomie`.
- **Negotiation / capability gating ACP:** eseguire sempre `initialize` e abilitare azioni UI (`Resume`, `Rinomina`, `Elimina`, `configOptions`, `available_commands_update`, `authMethods`) solo in base alle capability realmente annunciate dall'harness.
- **Isolamento DB OpenCode:** avviare sempre `opencode acp` con `OPENCODE_DB` puntato a un percorso assoluto dedicato (`opencode-roomie.db`), mantenendo condivisi configurazione globale OpenCode (`~/.config/opencode/` / equivalente Windows) e `auth.json`. Questo evita lock SQLite mentre l'utente usa OpenCode nel terminale.
- **Iniezione modelli custom e segreti:** iniettare i provider custom a runtime via `OPENCODE_CONFIG_CONTENT`, passando le API key dal keyring OS (`keyring`, service `roomie`) come variabili d'ambiente effimere del solo subprocess figlio con sintassi `{env:VAR_NAME}`.
  - **Bootstrap check obbligatorio:** alcune build di `opencode acp` possono ignorare `OPENCODE_CONFIG_CONTENT` / `OPENCODE_CONFIG_DIR` / `OPENCODE_CONFIG`. All'avvio verificare che i provider iniettati compaiano in `configOptions`/elenco modelli; se mancano, segnalare l'incompatibilità e proporre solo un fallback esplicito e reversibile (mai modificare silenziosamente il config globale dell'utente).
  - **Validazione endpoint Anthropic-compatibili:** il `base_url` per `@ai-sdk/anthropic` deve terminare con `/v1` (senza `/messages`).
- **Segreti:** non salvare né loggare mai API key in chiaro in `config.toml`, JSON, `roomie.db`, file di test o console. Non restituire segreti al frontend React.
- **Working directory (`cwd`):** default `$HOME` (Linux) / `%USERPROFILE%` (Windows), configurabile dall'utente. Passare sempre percorsi assoluti ad ACP; su `session/load`, `session/resume` e `session/fork` usare la `cwd` originaria della sessione.
- **Input vocale (STT):** trascrivere l'audio dentro `roomie` *prima* di `session/prompt`, perché alcuni harness ACP (es. OpenCode) ignorano i blocchi `audio`.
- **Handoff esterno:** eseguire sempre `session/close` prima di aprire terminale o IDE esterno sulla sessione. Per OpenCode includere esplicitamente `OPENCODE_DB="<percorso_assoluto>"` nel comando di resume.
- **Ciclo di vita subprocess:** spawn lazy; massimo un prompt attivo alla volta per singola `sessionId`; il crash di un adapter non deve bloccare la UI né le altre sessioni; in shutdown inviare `session/close` e chiudere `stdin` prima dell'eventuale kill forzato.
- **Comportamento Drawer:** handle sottile (4–6 px) con badge stato che in stato `idle` si nasconde automaticamente dopo ~1 s e riappare al passaggio del mouse sul bordo superiore o durante gli stati attivi (`running`, `awaiting_approval`, `completed`); apertura via hover o hotkey globale; auto-collasso con isteresi (default ~350 ms) sospeso se `Pin` è attivo o durante drag-and-drop, PTT, dropdown/modali aperti; apertura hover soppressa con app/giochi a schermo intero; notifiche OS solo quando il drawer è collassato o non ha il focus.

## 5. Sicurezza e privacy

- **ACP v1 non è una sandbox OS:** è un protocollo cooperativo; gli agenti girano con i privilegi dell'utente e `session/request_permission` ha natura *advisory*. Non descrivere i profili permessi (`Ask`, `Auto-Edit`, `Full-Auto`) come isolamento di sicurezza di sistema.
- Quando una sessione è in **`Full-Auto`** (o bypass equivalente), mantenere sempre un indicatore ad alta visibilità nell'header del drawer aperto (e sulla visiera della mascotte). Sull'handle collassato l'indicatore compare durante gli stati attivi o al passaggio del mouse: non è necessario mantenere una barra fissa a schermo in stato `idle`.
- **Nessuna lettura automatica di contesto desktop:** non leggere né inviare automaticamente clipboard o titolo finestra attiva all'apertura del drawer.
- Non eseguire comandi di adapter custom non fidati automaticamente senza configurazione esplicita dell'utente.

## 6. Percorsi runtime

| Risorsa | Linux | Windows |
| --- | --- | --- |
| Config `roomie` | `~/.config/roomie/config.toml` | `%APPDATA%\roomie\config.toml` |
| DB metadati `roomie` | `~/.local/share/roomie/roomie.db` | `%LOCALAPPDATA%\roomie\roomie.db` |
| DB isolato OpenCode (`OPENCODE_DB`) | `~/.local/share/roomie/opencode-roomie.db` | `%LOCALAPPDATA%\roomie\opencode-roomie.db` |
| Config/auth OpenCode condivisi | `~/.config/opencode/` + `~/.local/share/opencode/auth.json` | `%USERPROFILE%\.config\opencode\` (+ dir auth condivisa) |
| Keyring OS (`service`) | `roomie` (Secret Service) | `roomie` (Windows Credential Manager) |
| Variabili ambiente interne | Prefisso `ROOMIE_*` | Prefisso `ROOMIE_*` |

## 7. Comandi di build, check e test

Verifica sempre gli script effettivamente definiti in `package.json` e `scripts/` prima di eseguirli. Riferimento tipico:

```bash
# Frontend (root)
npx tsc --noEmit
npm run build

# Backend Rust (in src-tauri/ o con --manifest-path src-tauri/Cargo.toml)
cargo check --all-targets
cargo clippy --all-targets
cargo test

# Avvio dev completo (oppure scripts/dev-linux.sh / scripts/dev-windows.ps1 se presenti)
npm run tauri dev
```

Regole di testing:

- Per i test automatici di protocollo e lifecycle usa **`src-tauri/tests/mock_acp_server/`** e directory temporanee. Non eseguire test che fanno chiamate API reali, toccano il keyring reale o scrivono in `~/.config/opencode/` senza richiesta esplicita dell'utente.
- Quando modifichi `src-tauri/src/platform/` o dipendenze target-specifiche in `Cargo.toml`, segnala esplicitamente nella risposta se non hai potuto compilare o testare l'altro sistema operativo (Linux vs Windows).

## 8. Convenzioni di codice

- **Rust:** errori unificati via `src-tauri/src/error.rs` serializzabili verso il frontend; evitare `.unwrap()` / `.expect()` sui percorsi di I/O, IPC, processi figli e rete; mantenere `#[cfg(target_os = "...")]` confinati in `platform/`.
- **TypeScript / React:** `strict` attivo, evitare `any` non motivati; mantenere i tipi specchiati con i payload Rust in `src/types/`.
- **Ambito delle modifiche:** fare cambi minimali e mirati al task richiesto; non refattorizzare moduli estranei e non lasciare file orfani o codice dead.

## 9. Aggiornamento obbligatorio di `README.md`, `CHANGELOG.md`, `SPECS.md`, `SECURITY.md` e `CONTRIBUTING.md`

Ogni modifica sostanziale deve lasciare la documentazione coerente con lo stato reale del codice **nello stesso task/commit**:

### `README.md`
Aggiornalo ogni volta che cambi:
- prerequisiti, dipendenze OS, setup o comandi di build/dev/test;
- struttura del repository o file di configurazione (`config.toml`, variabili `ROOMIE_*`, percorsi runtime);
- harness supportati, stato delle feature/milestone (non presentare come pronte funzionalità solo stubbate, e rimuovi avvisi obsoleti quando una feature viene completata);
- scorciatoie, UX del drawer o limiti noti (es. note Wayland/Windows o compatibility check OpenCode).

### `CHANGELOG.md`
Mantienilo **in inglese** secondo **Keep a Changelog** (`Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`) e **SemVer**:
- Scrivi sempre tutte le voci e le intestazioni di `CHANGELOG.md` in **inglese**, anche quando la conversazione con l'utente avviene in italiano.
- Aggiungi le voci sotto **`## [Unreleased]`** per ogni modifica rilevante di comportamento, feature, config, fix, sicurezza o dipendenza chiave.
- Scrivi voci sintetiche, fattuali e orientate all'impatto per utente o sviluppatore (evita dump di dettagli interni banali o ref di variabili rinominate).
- Non spostare `[Unreleased]` in una sezione versionata (`## [x.y.z] - YYYY-MM-DD`) a meno che il task riguardi esplicitamente la preparazione di una release.
- Non aggiungere voci per typo banali nei commenti o micro-refactor puramente interni senza impatto osservabile.

### `SPECS.md`
- Se una modifica altera un requisito, un vincolo di sicurezza, un percorso runtime o un contratto ACP descritto in `SPECS.md`, aggiorna la sezione corrispondente (o segnala chiaramente il disallineamento nel riepilogo finale).

### `SECURITY.md`
- Aggiornalo ogni volta che cambiano: versioni supportate, canali o procedure di segnalazione vulnerabilità, modello di fiducia ACP/profili permessi, meccanismi di isolamento/contenimento (keyring, `fs/write_text_file`, bridge MCP loopback, validazione URL/path/archivi/STT) o garanzie di privacy.

### `CONTRIBUTING.md`
- Aggiornalo ogni volta che cambiano: prerequisiti o setup dell'ambiente di sviluppo, script/comandi di build/check/test, confini architetturali principali, flusso di contribuzione/PR o regole di testing.

### Versionamento (SemVer)

Ogni task che modifica il comportamento del software deve valutare e, se necessario, incrementare la versione in base alle modifiche effettuate:

- **Criteri SemVer:** `MAJOR` per modifiche incompatibili (breaking change a config, percorsi runtime, schema DB o contratti IPC/ACP); `MINOR` per nuove funzionalità retrocompatibili; `PATCH` per bug fix, sicurezza o miglioramenti senza nuove feature. Finché la versione è `0.y.z`, le breaking change incrementano `MINOR` e le feature/fix `PATCH`, salvo diversa indicazione dell'utente.
- **Nessun incremento** per task di sola documentazione, test, commenti o refactor interni senza impatto osservabile.
- **File da tenere allineati** (stessa versione ovunque): `package.json` (e `package-lock.json`), `src-tauri/Cargo.toml` (e `src-tauri/Cargo.lock`), `src-tauri/tauri.conf.json`.
- **Un solo incremento per task**, calcolato rispetto all'ultima versione rilasciata/committata; non incrementare più volte se la versione è già stata alzata nello stesso task o con modifiche non ancora rilasciate dello stesso livello (o inferiore).
- **Changelog:** le voci restano sotto `## [Unreleased]` (vedi sopra); non creare la sezione versionata né il tag Git `vX.Y.Z` salvo richiesta esplicita di release. Indica nel riepilogo finale la versione precedente, la nuova e la motivazione dell'incremento.

## 10. Commit Git a fine task

Al termine di ogni task che introduce modifiche al repository, l'agente deve creare una commit Git con un messaggio chiaro e coerente con quanto effettivamente svolto:

- **Quando fare commit:** dopo aver completato le modifiche, aggiornato la documentazione richiesta (sezione 9) ed eseguito build/check/test pertinenti. Non fare commit se il task era di sola lettura/analisi o se non ci sono file da committare.
- **Scope dello staging:** includi nello staging solo i file pertinenti al task corrente (verifica sempre `git status` e `git diff --staged`; evita di includere modifiche non correlate o file temporanei/segreti).
- **Formato del messaggio:** usa preferibilmente **Conventional Commits** (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, con scope opzionale es. `docs(agents): ...`), scrivendo un oggetto sintetico e fattuale che rispecchia cosa è stato fatto. Per task articolati, aggiungi un breve body con i punti principali.
- **Limiti e push:** in ambiente locale non eseguire `git push` salvo richiesta esplicita dell'utente. **Eccezione Antigravity Web:** se la sessione è in esecuzione su **Antigravity Web** (ambiente remoto), dopo la commit è obbligatorio eseguire `git push` delle modifiche sul branch remoto (eventuali nuovi branch creati nel task inclusi con `-u`). Non riscrivere mai la storia (`--amend` su commit già pubblicate, `reset --hard`, rebase) salvo richiesta esplicita dell'utente.

## 11. Checklist prima di concludere un task

Prima di chiudere l'intervento verifica:

- [ ] Nessuna violazione dei confini `platform/` e `commands/`.
- [ ] Nessun segreto in chiaro in codice, config, test o log.
- [ ] Build/typecheck/test pertinenti eseguiti (o dichiarato chiaramente cosa non è stato possibile eseguire).
- [ ] `README.md` aggiornato se setup, uso, config o stato feature sono cambiati.
- [ ] `CHANGELOG.md` aggiornato (in inglese) sotto `[Unreleased]` se la modifica ha impatto rilevante.
- [ ] `SECURITY.md` e `CONTRIBUTING.md` aggiornati se sono cambiati confini/garanzie di sicurezza, versioni supportate, prerequisiti, comandi o flussi di contribuzione.
- [ ] Versione incrementata secondo SemVer (se la modifica ha impatto) e allineata in `package.json`, `Cargo.toml`, `tauri.conf.json` e lockfile.
- [ ] Commit Git creata con un messaggio che rispecchia fedelmente le modifiche effettuate (su **Antigravity Web**, eseguire anche `git push`; in locale solo se richiesto).
- [ ] Riepilogo finale sintetico con file toccati, controlli eseguiti ed eventuali limiti o verifiche pendenti.