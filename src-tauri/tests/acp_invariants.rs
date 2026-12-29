//! Suite di test di integrazione ACP v1 e invarianti `roomie`.
//! Eseguibile con `cargo test --manifest-path src-tauri/Cargo.toml`
//! senza toccare API reali, keyring reale o `~/.config/opencode/`.

use std::collections::BTreeMap;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;

use roomie_lib::acp::adapters::opencode::OpenCodeAdapter;
use roomie_lib::acp::adapters::{AdapterContext, HarnessAdapter, SpawnSpec};
use roomie_lib::acp::client::{
    evaluate_permission_policy, normalize_config_options, AcpSubprocessClient,
};
use roomie_lib::acp::types::{
    AcpStreamEvent, AdapterConnectionState, ConfigOption, ConfigOptionChoice, ContentBlock,
    PermissionDecision,
};
use roomie_lib::context::scan_secrets;
use roomie_lib::drawer::PermissionProfile;
use roomie_lib::providers::{
    validate_provider, verify_opencode_bootstrap, CustomProviderConfig, ProviderProtocol,
};
use serde_json::json;

#[test]
fn opencode_adapter_enforces_isolated_db_and_env_in_resume() {
    let cwd = std::env::temp_dir();
    let db_path = cwd.join("roomie-test").join("opencode-roomie.db");
    let db_path_str = db_path.to_string_lossy().into_owned();
    let ctx = AdapterContext {
        opencode_db_path: db_path_str.clone(),
        opencode_config_content: Some(r#"{"provider":{}}"#.into()),
        ephemeral_secret_env: BTreeMap::from([(
            "ROOMIE_PROVIDER_KEY_DEMO".into(),
            "demo-val".into(),
        )]),
    };

    let spec = OpenCodeAdapter
        .spawn_spec(&ctx, &cwd)
        .expect("spawn spec valido");
    assert_eq!(spec.command, "opencode");
    assert_eq!(spec.args, vec!["acp"]);
    assert_eq!(
        spec.env.get("OPENCODE_DB").map(String::as_str),
        Some(db_path_str.as_str())
    );

    let resume = OpenCodeAdapter.resume_command(&ctx, "sess-42");
    assert!(resume.contains("OPENCODE_DB="));
    assert!(resume.contains(&db_path_str));
    assert!(resume.contains("sess-42"));

    let injected: serde_json::Value = serde_json::from_str(
        spec.env
            .get("OPENCODE_CONFIG_CONTENT")
            .expect("OPENCODE_CONFIG_CONTENT presente"),
    )
    .expect("OPENCODE_CONFIG_CONTENT JSON valido");
    assert!(injected.get("provider").is_some());
    assert_eq!(injected["permission"]["edit"], "ask");
    assert_eq!(injected["permission"]["bash"], "ask");
    assert_eq!(injected["permission"]["webfetch"], "ask");
    assert_eq!(injected["permission"]["external_directory"], "ask");
    assert_eq!(injected["permission"]["doom_loop"], "ask");
}

#[test]
fn opencode_adapter_injects_permission_delegation_when_config_is_none() {
    let cwd = std::env::temp_dir();
    let db_path = cwd.join("roomie-test").join("opencode-roomie.db");
    let ctx = AdapterContext {
        opencode_db_path: db_path.to_string_lossy().into_owned(),
        opencode_config_content: None,
        ephemeral_secret_env: BTreeMap::new(),
    };
    let spec = OpenCodeAdapter
        .spawn_spec(&ctx, &cwd)
        .expect("spawn spec valido");
    let injected: serde_json::Value = serde_json::from_str(
        spec.env
            .get("OPENCODE_CONFIG_CONTENT")
            .expect("OPENCODE_CONFIG_CONTENT presente anche senza provider custom"),
    )
    .expect("OPENCODE_CONFIG_CONTENT JSON valido");
    assert_eq!(injected["permission"]["edit"], "ask");
    assert_eq!(injected["permission"]["bash"], "ask");
    assert_eq!(injected["permission"]["webfetch"], "ask");
    assert_eq!(injected["permission"]["external_directory"], "ask");
    assert_eq!(injected["permission"]["doom_loop"], "ask");
}

#[test]
fn opencode_bootstrap_detects_missing_injected_provider() {
    let injected = vec![CustomProviderConfig {
        id: "acme".into(),
        display_name: "Acme".into(),
        protocol: ProviderProtocol::AnthropicCompatible,
        base_url: "https://api.acme.test/v1".into(),
        models: vec![],
        secret_ref: "provider:acme".into(),
    }];
    assert!(validate_provider(&injected[0]).is_ok());

    let missing_result = verify_opencode_bootstrap(&injected, &[]);
    assert!(!missing_result.ok);
    assert!(missing_result.fallback_available);
    assert_eq!(missing_result.missing_provider_ids, vec!["acme"]);

    let ok_options = vec![ConfigOption {
        id: "model".into(),
        label: "Modello".into(),
        category: "model".into(),
        current_value: "acme/model-1".into(),
        options: vec![ConfigOptionChoice {
            value: "acme/model-1".into(),
            label: "Acme Model 1".into(),
            description: None,
        }],
    }];
    let ok_result = verify_opencode_bootstrap(&injected, &ok_options);
    assert!(ok_result.ok);
    assert!(!ok_result.fallback_available);
}

#[test]
fn permission_policy_matches_profiles() {
    assert_eq!(evaluate_permission_policy(PermissionProfile::Ask, "edit"), None);
    assert_eq!(
        evaluate_permission_policy(PermissionProfile::AutoEdit, "edit"),
        Some(PermissionDecision::AllowOnce)
    );
    assert_eq!(
        evaluate_permission_policy(PermissionProfile::AutoEdit, "shell"),
        None
    );
    assert_eq!(
        evaluate_permission_policy(PermissionProfile::FullAuto, "shell"),
        Some(PermissionDecision::AllowOnce)
    );
}

#[test]
fn secret_scanner_flags_common_tokens() {
    let sample = "Authorization: Bearer sk-1234567890abcdef and ghp_1234567890abcdef";
    let findings = scan_secrets(sample);
    assert!(findings.len() >= 2);
}

#[test]
fn config_options_normalizes_grouped_and_legacy_shapes() {
    let grouped = json!({
        "configOptions": [
            {
                "id": "model",
                "name": "Model",
                "category": "model",
                "currentValue": "g/neon",
                "options": [
                    {
                        "name": "Google",
                        "options": [
                            { "value": "g/neon", "name": "Gemini Neon" }
                        ]
                    }
                ]
            }
        ]
    });
    let (opts, legacy_m, legacy_mo) = normalize_config_options(&grouped);
    assert!(!legacy_m);
    assert!(!legacy_mo);
    assert_eq!(opts.len(), 1);
    assert_eq!(opts[0].label, "Model");
    assert_eq!(opts[0].options[0].label, "Google · Gemini Neon");

    let legacy = json!({
        "models": {
            "currentModelId": "m-1",
            "availableModels": [{ "modelId": "m-1", "name": "Model 1" }]
        },
        "modes": {
            "currentModeId": "agent",
            "availableModes": [{ "id": "agent", "name": "Agent" }]
        }
    });
    let (lopts, lm, lmo) = normalize_config_options(&legacy);
    assert!(lm);
    assert!(lmo);
    assert_eq!(lopts.len(), 2);
}

#[test]
fn streaming_prompt_emits_thoughts_tools_and_text_deltas() {
    let mock_bin = env!("CARGO_BIN_EXE_mock_acp_server");
    let events = Arc::new(Mutex::new(Vec::<AcpStreamEvent>::new()));
    let events_ref = Arc::clone(&events);

    let client = AcpSubprocessClient::with_hooks(
        "mock",
        Arc::new(move |ev| {
            if let Ok(mut guard) = events_ref.lock() {
                guard.push(ev);
            }
        }),
        Arc::new(|| PermissionProfile::Ask),
    );

    let spec = SpawnSpec {
        command: mock_bin.to_string(),
        args: vec![],
        env: BTreeMap::new(),
        cwd: None,
    };
    let caps = client.spawn_and_initialize(&spec).expect("init ok");
    assert_eq!(caps.agent_name.as_deref(), Some("mock-acp-server"));

    let temp_cwd = std::env::temp_dir();
    let temp_cwd_str = temp_cwd.to_string_lossy();
    let created = client.new_session(&temp_cwd_str).expect("new_session ok");
    let session_id = created["sessionId"].as_str().expect("sessionId");

    let (text, stop_reason) = client
        .send_prompt_blocks(
            session_id,
            vec![ContentBlock::Text {
                text: "Ciao".into(),
            }],
        )
        .expect("prompt ok");

    assert_eq!(stop_reason, "end_turn");
    assert_eq!(text, "Ciao da mock ACP!");

    client.shutdown();

    let captured = events.lock().expect("events lock");
    assert!(captured
        .iter()
        .any(|e| matches!(e, AcpStreamEvent::SessionThoughtDelta { .. })));
    assert!(captured.iter().any(|e| matches!(
        e,
        AcpStreamEvent::ToolCallUpdate { tool_call, .. } if tool_call.diff.is_some()
    )));
    let deltas: String = captured
        .iter()
        .filter_map(|e| match e {
            AcpStreamEvent::SessionTextDelta { delta, .. } => Some(delta.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(deltas, "Ciao da mock ACP!");
}

#[test]
fn permission_request_auto_approves_in_full_auto_and_resolves_concurrently_under_ask() {
    let mock_bin = env!("CARGO_BIN_EXE_mock_acp_server");
    let temp_cwd = std::env::temp_dir();
    let temp_cwd_str = temp_cwd.to_string_lossy();
    let spec = SpawnSpec {
        command: mock_bin.to_string(),
        args: vec![],
        env: BTreeMap::new(),
        cwd: None,
    };

    // 1) FullAuto: auto-approva senza emettere PermissionRequested.
    let perm_count = Arc::new(Mutex::new(0usize));
    let perm_count_ref = Arc::clone(&perm_count);
    let full_client = AcpSubprocessClient::with_hooks(
        "mock-full",
        Arc::new(move |ev| {
            if matches!(ev, AcpStreamEvent::PermissionRequested { .. }) {
                *perm_count_ref.lock().unwrap() += 1;
            }
        }),
        Arc::new(|| PermissionProfile::FullAuto),
    );
    full_client.spawn_and_initialize(&spec).expect("init ok");
    let created = full_client.new_session(&temp_cwd_str).expect("session ok");
    let sid = created["sessionId"].as_str().unwrap().to_string();
    let (text, _) = full_client
        .send_prompt_blocks(
            &sid,
            vec![ContentBlock::Text {
                text: "NEED_PERMISSION".into(),
            }],
        )
        .expect("prompt ok");
    assert_eq!(text, "Ciao perm:allow_once");
    assert_eq!(*perm_count.lock().unwrap(), 0);
    full_client.shutdown();

    // 2) Ask: emette PermissionRequested e riprende quando resolve_permission viene invocato.
    let (req_tx, req_rx) = mpsc::channel();
    let ask_client = Arc::new(AcpSubprocessClient::with_hooks(
        "mock-ask",
        Arc::new(move |ev| {
            if let AcpStreamEvent::PermissionRequested { request } = ev {
                let _ = req_tx.send(request);
            }
        }),
        Arc::new(|| PermissionProfile::Ask),
    ));
    ask_client.spawn_and_initialize(&spec).expect("init ok");
    let created_ask = ask_client.new_session(&temp_cwd_str).expect("session ok");
    let sid_ask = created_ask["sessionId"].as_str().unwrap().to_string();

    let client_for_thread = Arc::clone(&ask_client);
    let handle = thread::spawn(move || {
        client_for_thread.send_prompt_blocks(
            &sid_ask,
            vec![ContentBlock::Text {
                text: "NEED_PERMISSION".into(),
            }],
        )
    });

    let req = req_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .expect("permission event arrived");
    ask_client
        .resolve_permission(&req.request_id, PermissionDecision::AllowOnce)
        .expect("resolve permission ok");

    let (ask_text, _) = handle.join().expect("thread ok").expect("prompt ok");
    assert_eq!(ask_text, "Ciao perm:allow_once");
    ask_client.shutdown();
}

#[test]
fn reject_permission_sends_cancelled_when_no_reject_option_is_offered() {
    let mock_bin = env!("CARGO_BIN_EXE_mock_acp_server");
    let temp_cwd = std::env::temp_dir();
    let temp_cwd_str = temp_cwd.to_string_lossy();
    let spec = SpawnSpec {
        command: mock_bin.to_string(),
        args: vec![],
        env: BTreeMap::new(),
        cwd: None,
    };
    let (req_tx, req_rx) = mpsc::channel();
    let client = Arc::new(AcpSubprocessClient::with_hooks(
        "mock-no-reject",
        Arc::new(move |ev| {
            if let AcpStreamEvent::PermissionRequested { request } = ev {
                let _ = req_tx.send(request);
            }
        }),
        Arc::new(|| PermissionProfile::Ask),
    ));
    client.spawn_and_initialize(&spec).expect("init ok");
    let created = client.new_session(&temp_cwd_str).expect("session ok");
    let sid = created["sessionId"].as_str().unwrap().to_string();

    let client_thread = Arc::clone(&client);
    let handle = thread::spawn(move || {
        client_thread.send_prompt_blocks(
            &sid,
            vec![ContentBlock::Text {
                text: "NEED_PERMISSION_NO_REJECT".into(),
            }],
        )
    });

    let req = req_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .expect("permission event arrived");
    client
        .resolve_permission(&req.request_id, PermissionDecision::RejectOnce)
        .expect("resolve reject ok");

    let (text, _) = handle.join().expect("thread ok").expect("prompt ok");
    assert_eq!(text, "Ciao perm:cancelled");
    client.shutdown();
}

#[test]
fn fork_session_returns_new_session_id_and_tracks_cwd() {
    let mock_bin = env!("CARGO_BIN_EXE_mock_acp_server");
    let temp_cwd = std::env::temp_dir();
    let temp_cwd_str = temp_cwd.to_string_lossy();
    let spec = SpawnSpec {
        command: mock_bin.to_string(),
        args: vec![],
        env: BTreeMap::new(),
        cwd: None,
    };
    let client = AcpSubprocessClient::with_hooks(
        "mock-fork",
        Arc::new(|_| {}),
        Arc::new(|| PermissionProfile::Ask),
    );
    client.spawn_and_initialize(&spec).expect("init ok");
    let created = client.new_session(&temp_cwd_str).expect("session ok");
    let sid = created["sessionId"].as_str().unwrap().to_string();
    let forked = client
        .fork_session_with_mcp(&sid, &temp_cwd_str, &[])
        .expect("fork ok");
    assert_eq!(forked["sessionId"].as_str(), Some("mock-session-fork-1"));
    client.shutdown();
}

#[test]
fn opencode_resume_command_escapes_shell_metacharacters() {
    let ctx = AdapterContext {
        opencode_db_path: "/tmp/my \"db\"/$HOME/`id`.db".into(),
        opencode_config_content: None,
        ephemeral_secret_env: BTreeMap::new(),
    };
    let cmd = OpenCodeAdapter.resume_command(&ctx, "sess;rm -rf /");
    assert!(!cmd.contains(";rm -rf /") || cmd.contains("'sess;rm -rf /'"));
    if cfg!(not(target_os = "windows")) {
        assert!(cmd.contains(r#"\"db\""#));
        assert!(cmd.contains(r#"\$HOME"#));
        assert!(cmd.contains(r#"\`id\`"#));
        assert!(cmd.contains("'sess;rm -rf /'"));
    } else {
        assert!(cmd.contains("$env:OPENCODE_DB='"));
    }
}

#[test]
fn fs_write_text_file_enforces_cwd_containment_and_confirmation_flow() {
    let mock_bin = env!("CARGO_BIN_EXE_mock_acp_server");
    let base = std::env::temp_dir().join(format!("roomie-fswrite-test-{}", uuid::Uuid::new_v4()));
    let cwd = base.join("cwd");
    let outside = base.join("outside");
    std::fs::create_dir_all(&cwd).expect("create cwd");
    std::fs::create_dir_all(&outside).expect("create outside");
    let cwd_str = cwd.to_string_lossy().into_owned();
    let spec = SpawnSpec {
        command: mock_bin.to_string(),
        args: vec![],
        env: BTreeMap::new(),
        cwd: None,
    };

    // 1) Inside cwd under Ask: allowed immediately with no PermissionRequested.
    let perm_count = Arc::new(Mutex::new(0usize));
    let perm_count_ref = Arc::clone(&perm_count);
    let inside_client = AcpSubprocessClient::with_hooks(
        "mock-write-inside",
        Arc::new(move |ev| {
            if matches!(ev, AcpStreamEvent::PermissionRequested { .. }) {
                *perm_count_ref.lock().unwrap() += 1;
            }
        }),
        Arc::new(|| PermissionProfile::Ask),
    );
    inside_client.spawn_and_initialize(&spec).expect("init ok");
    let created = inside_client.new_session(&cwd_str).expect("session ok");
    let sid = created["sessionId"].as_str().unwrap().to_string();
    let inside_target = cwd.join("ok.txt");
    let (text, _) = inside_client
        .send_prompt_blocks(
            &sid,
            vec![ContentBlock::Text {
                text: format!("WRITE_FILE:{}", inside_target.display()),
            }],
        )
        .expect("prompt ok");
    assert_eq!(text, "Ciao write:ok");
    assert_eq!(*perm_count.lock().unwrap(), 0);
    assert_eq!(
        std::fs::read_to_string(&inside_target).expect("read written"),
        "written-by-mock"
    );
    inside_client.shutdown();

    // 2) Outside cwd under Ask: RejectOnce returns -32003, AllowOnce writes once, AllowAlways allowlists dir.
    let (req_tx, req_rx) = mpsc::channel();
    let ask_client = Arc::new(AcpSubprocessClient::with_hooks(
        "mock-write-ask",
        Arc::new(move |ev| {
            if let AcpStreamEvent::PermissionRequested { request } = ev {
                let _ = req_tx.send(request);
            }
        }),
        Arc::new(|| PermissionProfile::Ask),
    ));
    ask_client.spawn_and_initialize(&spec).expect("init ok");
    let created_ask = ask_client.new_session(&cwd_str).expect("session ok");
    let sid_ask = created_ask["sessionId"].as_str().unwrap().to_string();

    // 2a) RejectOnce
    let denied_target = outside.join("denied.txt");
    let denied_arg = format!("WRITE_FILE:{}", denied_target.display());
    let c1 = Arc::clone(&ask_client);
    let s1 = sid_ask.clone();
    let h1 = thread::spawn(move || {
        c1.send_prompt_blocks(&s1, vec![ContentBlock::Text { text: denied_arg }])
    });
    let req1 = req_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .expect("permission event for denied write");
    assert_eq!(req1.kind, "external_write");
    ask_client
        .resolve_permission(&req1.request_id, PermissionDecision::RejectOnce)
        .expect("resolve reject ok");
    let (res1, _) = h1.join().expect("thread ok").expect("prompt ok");
    assert_eq!(res1, "Ciao write:err:-32003");
    assert!(!denied_target.exists());

    // 2b) AllowOnce
    let once_target = outside.join("once.txt");
    let once_arg = format!("WRITE_FILE:{}", once_target.display());
    let c2 = Arc::clone(&ask_client);
    let s2 = sid_ask.clone();
    let h2 = thread::spawn(move || {
        c2.send_prompt_blocks(&s2, vec![ContentBlock::Text { text: once_arg }])
    });
    let req2 = req_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .expect("permission event for allow_once write");
    assert_eq!(req2.kind, "external_write");
    ask_client
        .resolve_permission(&req2.request_id, PermissionDecision::AllowOnce)
        .expect("resolve allow_once ok");
    let (res2, _) = h2.join().expect("thread ok").expect("prompt ok");
    assert_eq!(res2, "Ciao write:ok");
    assert!(once_target.exists());

    // 2c) AllowAlways -> subsequent write in same external dir requires no prompt
    let always_target = outside.join("always1.txt");
    let always_arg = format!("WRITE_FILE:{}", always_target.display());
    let c3 = Arc::clone(&ask_client);
    let s3 = sid_ask.clone();
    let h3 = thread::spawn(move || {
        c3.send_prompt_blocks(&s3, vec![ContentBlock::Text { text: always_arg }])
    });
    let req3 = req_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .expect("permission event for allow_always write");
    ask_client
        .resolve_permission(&req3.request_id, PermissionDecision::AllowAlways)
        .expect("resolve allow_always ok");
    let (res3, _) = h3.join().expect("thread ok").expect("prompt ok");
    assert_eq!(res3, "Ciao write:ok");
    assert!(always_target.exists());

    let allowlisted_target = outside.join("always2.txt");
    let (res4, _) = ask_client
        .send_prompt_blocks(
            &sid_ask,
            vec![ContentBlock::Text {
                text: format!("WRITE_FILE:{}", allowlisted_target.display()),
            }],
        )
        .expect("allowlisted prompt ok");
    assert_eq!(res4, "Ciao write:ok");
    assert!(allowlisted_target.exists());
    assert!(req_rx.try_recv().is_err());
    ask_client.shutdown();

    // 3) Outside cwd under FullAuto: auto-allowed without PermissionRequested.
    let full_perm_count = Arc::new(Mutex::new(0usize));
    let full_perm_ref = Arc::clone(&full_perm_count);
    let full_client = AcpSubprocessClient::with_hooks(
        "mock-write-full",
        Arc::new(move |ev| {
            if matches!(ev, AcpStreamEvent::PermissionRequested { .. }) {
                *full_perm_ref.lock().unwrap() += 1;
            }
        }),
        Arc::new(|| PermissionProfile::FullAuto),
    );
    full_client.spawn_and_initialize(&spec).expect("init ok");
    let created_full = full_client.new_session(&cwd_str).expect("session ok");
    let sid_full = created_full["sessionId"].as_str().unwrap().to_string();
    let full_target = outside.join("full_auto.txt");
    let (res_full, _) = full_client
        .send_prompt_blocks(
            &sid_full,
            vec![ContentBlock::Text {
                text: format!("WRITE_FILE:{}", full_target.display()),
            }],
        )
        .expect("full_auto prompt ok");
    assert_eq!(res_full, "Ciao write:ok");
    assert_eq!(*full_perm_count.lock().unwrap(), 0);
    assert!(full_target.exists());
    full_client.shutdown();

    let _ = std::fs::remove_dir_all(&base);
}

#[test]
fn mock_acp_server_crash_emits_disconnected_without_affecting_other_client() {
    let bin = env!("CARGO_BIN_EXE_mock_acp_server");
    let spec = SpawnSpec {
        command: bin.to_string(),
        args: vec![],
        env: BTreeMap::new(),
        cwd: None,
    };

    let disconnected = Arc::new(Mutex::new(false));
    let disconnected_ref = Arc::clone(&disconnected);
    let crashing = AcpSubprocessClient::with_hooks(
        "mock-crash",
        Arc::new(move |ev| {
            if let AcpStreamEvent::AdapterStateChanged { state, .. } = ev {
                if state == AdapterConnectionState::Disconnected {
                    *disconnected_ref.lock().unwrap() = true;
                }
            }
        }),
        Arc::new(|| PermissionProfile::Ask),
    );
    let healthy = AcpSubprocessClient::new("mock-healthy");

    crashing.spawn_and_initialize(&spec).expect("crash init");
    healthy.spawn_and_initialize(&spec).expect("healthy init");
    let sid_crash = crashing
        .new_session(&std::env::temp_dir().to_string_lossy())
        .expect("crash session")["sessionId"]
        .as_str()
        .unwrap()
        .to_string();
    let sid_ok = healthy
        .new_session(&std::env::temp_dir().to_string_lossy())
        .expect("healthy session")["sessionId"]
        .as_str()
        .unwrap()
        .to_string();

    let crash_res = crashing.send_prompt_blocks(
        &sid_crash,
        vec![ContentBlock::Text {
            text: "__crash__".to_string(),
        }],
    );
    assert!(crash_res.is_err());

    let mut saw_disconnect = false;
    for _ in 0..40 {
        if *disconnected.lock().unwrap() {
            saw_disconnect = true;
            break;
        }
        thread::sleep(std::time::Duration::from_millis(25));
    }
    assert!(saw_disconnect, "expected Disconnected event on subprocess crash");

    let (ok_text, ok_reason) = healthy
        .send_prompt_blocks(
            &sid_ok,
            vec![ContentBlock::Text {
                text: "still alive".to_string(),
            }],
        )
        .expect("healthy client should remain unaffected");
    assert_eq!(ok_text, "Ciao da mock ACP!");
    assert_eq!(ok_reason, "end_turn");

    crashing.shutdown();
    healthy.shutdown();
}

#[test]
fn mock_acp_server_auth_required_transitions_adapter_state() {
    let bin = env!("CARGO_BIN_EXE_mock_acp_server");
    let spec = SpawnSpec {
        command: bin.to_string(),
        args: vec![],
        env: BTreeMap::new(),
        cwd: None,
    };
    let saw_auth = Arc::new(Mutex::new(false));
    let saw_auth_ref = Arc::clone(&saw_auth);
    let client = AcpSubprocessClient::with_hooks(
        "mock-auth",
        Arc::new(move |ev| {
            if let AcpStreamEvent::AdapterStateChanged { state, .. } = ev {
                if state == AdapterConnectionState::AuthRequired {
                    *saw_auth_ref.lock().unwrap() = true;
                }
            }
        }),
        Arc::new(|| PermissionProfile::Ask),
    );
    client.spawn_and_initialize(&spec).expect("init ok");
    let sid = client
        .new_session(&std::env::temp_dir().to_string_lossy())
        .expect("session ok")["sessionId"]
        .as_str()
        .unwrap()
        .to_string();

    let err = client.send_prompt_blocks(
        &sid,
        vec![ContentBlock::Text {
            text: "__auth_required__".to_string(),
        }],
    );
    assert!(err.is_err());
    assert!(*saw_auth.lock().unwrap(), "expected AuthRequired state event");
    client.shutdown();
}

#[test]
fn mock_acp_server_emits_retry_and_compaction_status_updates() {
    let bin = env!("CARGO_BIN_EXE_mock_acp_server");
    let spec = SpawnSpec {
        command: bin.to_string(),
        args: vec![],
        env: BTreeMap::new(),
        cwd: None,
    };
    let statuses = Arc::new(Mutex::new(Vec::<(String, Option<u32>, Option<u32>)>::new()));
    let statuses_ref = Arc::clone(&statuses);
    let client = AcpSubprocessClient::with_hooks(
        "mock-status",
        Arc::new(move |ev| {
            if let AcpStreamEvent::SessionStatusUpdated {
                status_kind,
                attempt,
                max_attempts,
                ..
            } = ev
            {
                statuses_ref
                    .lock()
                    .unwrap()
                    .push((status_kind, attempt, max_attempts));
            }
        }),
        Arc::new(|| PermissionProfile::Ask),
    );
    client.spawn_and_initialize(&spec).expect("init ok");
    let sid = client
        .new_session(&std::env::temp_dir().to_string_lossy())
        .expect("session ok")["sessionId"]
        .as_str()
        .unwrap()
        .to_string();

    let (text, _) = client
        .send_prompt_blocks(
            &sid,
            vec![ContentBlock::Text {
                text: "__status_updates__".to_string(),
            }],
        )
        .expect("status prompt ok");
    assert_eq!(text, "done");
    let recorded = statuses.lock().unwrap().clone();
    assert_eq!(
        recorded,
        vec![
            ("retrying".to_string(), Some(2), Some(3)),
            ("compacted".to_string(), None, None),
        ]
    );
    client.shutdown();
}

#[test]
fn acp_manager_shutdown_sends_session_close_and_reaps_idle_adapters() {
    let bin = env!("CARGO_BIN_EXE_mock_acp_server");
    let marker = std::env::temp_dir().join(format!("roomie-close-marker-{}", uuid::Uuid::new_v4()));
    let mut env = BTreeMap::new();
    env.insert(
        "ROOMIE_CLOSE_MARKER".to_string(),
        marker.to_string_lossy().into_owned(),
    );

    let custom = roomie_lib::acp::types::CustomAdapterConfig {
        id: "mock-mgr".to_string(),
        display_name: "Mock Manager".to_string(),
        command: bin.to_string(),
        args: vec![],
        env,
        resume_template: None,
    };
    let manager = roomie_lib::acp::AcpManager::with_custom_adapters(vec![custom]);
    let ctx = AdapterContext {
        opencode_db_path: "/tmp/roomie-test/opencode-roomie.db".into(),
        opencode_config_content: None,
        ephemeral_secret_env: BTreeMap::new(),
    };
    let cwd = std::env::temp_dir();

    let created = manager
        .create_session("mock-mgr", &ctx, &cwd, &[], None)
        .expect("create session ok");
    assert!(!manager.list_sessions().expect("list sessions").is_empty());

    // Zero timeout should not reap anything.
    assert!(manager
        .reap_idle_adapters(std::time::Duration::ZERO)
        .is_empty());

    // Very short timeout after sleep should reap and close session cleanly.
    thread::sleep(std::time::Duration::from_millis(30));
    let reaped = manager.reap_idle_adapters(std::time::Duration::from_millis(10));
    assert_eq!(reaped, vec!["mock-mgr".to_string()]);
    assert!(manager.list_sessions().expect("list sessions").is_empty());
    let recorded_sid = std::fs::read_to_string(&marker).expect("close marker written");
    assert_eq!(recorded_sid, created.session_id);

    // Also verify shutdown_all writes session/close marker.
    let _ = std::fs::remove_file(&marker);
    let created2 = manager
        .create_session("mock-mgr", &ctx, &cwd, &[], None)
        .expect("create session 2 ok");
    manager.shutdown_all();
    let recorded_sid2 = std::fs::read_to_string(&marker).expect("close marker 2 written");
    assert_eq!(recorded_sid2, created2.session_id);

    let _ = std::fs::remove_file(&marker);
}


type MockOrchestratorFixture = (
    Arc<roomie_lib::acp::AcpManager>,
    Arc<roomie_lib::acp::OrchestratorManager>,
    Arc<Mutex<Vec<roomie_lib::acp::OrchestratorEvent>>>,
    roomie_lib::acp::orchestrator::AdapterContextBuilder,
);

fn build_mock_orchestrator_manager(
    mock_adapters: Vec<roomie_lib::acp::CustomAdapterConfig>,
) -> MockOrchestratorFixture {
    let acp = Arc::new(roomie_lib::acp::AcpManager::with_custom_adapters(mock_adapters));
    let bridge = Arc::new(roomie_lib::acp::OrchestratorMcpBridge::start().expect("bridge start"));
    acp.set_orchestrator_bridge(bridge);

    let orch = Arc::new(roomie_lib::acp::OrchestratorManager::default());
    let events = Arc::new(Mutex::new(Vec::new()));
    let events_sink = Arc::clone(&events);
    orch.set_event_sink(Arc::new(move |ev| {
        events_sink.lock().unwrap().push(ev);
    }));

    let ctx_builder: roomie_lib::acp::orchestrator::AdapterContextBuilder = Arc::new(|_| {
        Ok((
            roomie_lib::acp::adapters::AdapterContext {
                opencode_db_path: String::new(),
                opencode_config_content: None,
                ephemeral_secret_env: BTreeMap::new(),
            },
            Vec::new(),
        ))
    });

    (acp, orch, events, ctx_builder)
}

#[test]
fn orchestrator_build_mode_cross_and_same_harness() {
    let mock_bin = env!("CARGO_BIN_EXE_mock_acp_server").to_string();
    let cwd = std::env::temp_dir().join(format!("roomie-orch-build-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&cwd).expect("cwd");
    let cwd_str = cwd.to_string_lossy().into_owned();

    let adapters = vec![
        roomie_lib::acp::CustomAdapterConfig {
            id: "mock_orch".into(),
            display_name: "Mock Orch".into(),
            command: mock_bin.clone(),
            args: vec![],
            env: BTreeMap::new(),
            resume_template: None,
        },
        roomie_lib::acp::CustomAdapterConfig {
            id: "mock_exec".into(),
            display_name: "Mock Exec".into(),
            command: mock_bin,
            args: vec![],
            env: BTreeMap::new(),
            resume_template: None,
        },
    ];

    // Cross-harness Build mode.
    let (acp, orch, events, ctx_builder) = build_mock_orchestrator_manager(adapters.clone());
    let cfg = roomie_lib::storage::OrchestratorConfig {
        enabled: true,
        orchestrator: roomie_lib::storage::OrchestratorRoleConfig {
            harness_id: "mock_orch".into(),
            model_id: "mock/orch".into(),
            reasoning: Some("high".into()),
        },
        executor: roomie_lib::storage::OrchestratorRoleConfig {
            harness_id: "mock_exec".into(),
            model_id: "mock/exec".into(),
            reasoning: Some("low".into()),
        },
        default_mode: "build".into(),
        max_iterations: 5,
    };
    let status = orch
        .run_user_turn(
            &acp,
            &ctx_builder,
            "thread-cross",
            &cwd_str,
            cfg.clone(),
            roomie_lib::acp::OrchestratorMode::Build,
            vec![ContentBlock::Text {
                text: "__orch_plan_once__".into(),
            }],
            None,
            None,
        )
        .expect("cross-harness build ok");
    assert_eq!(status, roomie_lib::acp::OrchestratorRunStatus::Completed);

    let recorded = events.lock().unwrap().clone();
    let phases: Vec<_> = recorded
        .iter()
        .filter_map(|e| match e {
            roomie_lib::acp::OrchestratorEvent::PhaseStarted { phase, .. } => Some(*phase),
            _ => None,
        })
        .collect();
    assert_eq!(
        phases,
        vec![
            roomie_lib::acp::OrchestratorPhase::Planning,
            roomie_lib::acp::OrchestratorPhase::Executing,
            roomie_lib::acp::OrchestratorPhase::Reviewing,
        ]
    );
    acp.shutdown_all();

    // Same-harness two-model Build mode.
    let (acp2, orch2, events2, ctx_builder2) = build_mock_orchestrator_manager(adapters);
    let mut same_cfg = cfg;
    same_cfg.executor.harness_id = "mock_orch".into();
    let status2 = orch2
        .run_user_turn(
            &acp2,
            &ctx_builder2,
            "thread-same",
            &cwd_str,
            same_cfg,
            roomie_lib::acp::OrchestratorMode::Build,
            vec![ContentBlock::Text {
                text: "__orch_plan_once__".into(),
            }],
            None,
            None,
        )
        .expect("same-harness build ok");
    assert_eq!(status2, roomie_lib::acp::OrchestratorRunStatus::Completed);
    let evs2 = events2.lock().unwrap().clone();
    let sessions_updated = evs2
        .iter()
        .rev()
        .find_map(|e| match e {
            roomie_lib::acp::OrchestratorEvent::SessionsUpdated {
                orchestrator_session_id,
                executor_session_id,
                ..
            } => Some((orchestrator_session_id.clone(), executor_session_id.clone())),
            _ => None,
        })
        .expect("sessions updated");
    assert_ne!(
        Some(sessions_updated.0),
        sessions_updated.1,
        "same-harness orchestrator and executor must use distinct session IDs"
    );
    acp2.shutdown_all();
    let _ = std::fs::remove_dir_all(&cwd);
}

#[test]
fn orchestrator_plan_mode_approve_reject_and_direct_answer() {
    let mock_bin = env!("CARGO_BIN_EXE_mock_acp_server").to_string();
    let cwd = std::env::temp_dir().join(format!("roomie-orch-plan-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&cwd).expect("cwd");
    let cwd_str = cwd.to_string_lossy().into_owned();

    let adapters = vec![
        roomie_lib::acp::CustomAdapterConfig {
            id: "mock_orch".into(),
            display_name: "Mock Orch".into(),
            command: mock_bin.clone(),
            args: vec![],
            env: BTreeMap::new(),
            resume_template: None,
        },
        roomie_lib::acp::CustomAdapterConfig {
            id: "mock_exec".into(),
            display_name: "Mock Exec".into(),
            command: mock_bin,
            args: vec![],
            env: BTreeMap::new(),
            resume_template: None,
        },
    ];
    let cfg = roomie_lib::storage::OrchestratorConfig {
        enabled: true,
        orchestrator: roomie_lib::storage::OrchestratorRoleConfig {
            harness_id: "mock_orch".into(),
            model_id: "mock/orch".into(),
            reasoning: None,
        },
        executor: roomie_lib::storage::OrchestratorRoleConfig {
            harness_id: "mock_exec".into(),
            model_id: "mock/exec".into(),
            reasoning: None,
        },
        default_mode: "plan".into(),
        max_iterations: 5,
    };

    // Approve flow.
    let (acp, orch, events, ctx_builder) = build_mock_orchestrator_manager(adapters.clone());
    let paused = orch
        .run_user_turn(
            &acp,
            &ctx_builder,
            "thread-approve",
            &cwd_str,
            cfg.clone(),
            roomie_lib::acp::OrchestratorMode::Plan,
            vec![ContentBlock::Text {
                text: "__orch_plan_once__".into(),
            }],
            None,
            None,
        )
        .expect("plan pause ok");
    assert_eq!(
        paused,
        roomie_lib::acp::OrchestratorRunStatus::AwaitingPlanApproval
    );
    let plan_id = events
        .lock()
        .unwrap()
        .iter()
        .find_map(|e| match e {
            roomie_lib::acp::OrchestratorEvent::PlanReady { plan_id, .. } => Some(plan_id.clone()),
            _ => None,
        })
        .expect("plan_ready event");
    let finished = orch
        .approve_plan_and_continue(&acp, &ctx_builder, "thread-approve", &plan_id)
        .expect("approve ok");
    assert_eq!(finished, roomie_lib::acp::OrchestratorRunStatus::Completed);
    acp.shutdown_all();

    // Reject flow: executor must never be spawned.
    let (acp_rej, orch_rej, events_rej, ctx_builder_rej) =
        build_mock_orchestrator_manager(adapters.clone());
    let paused_rej = orch_rej
        .run_user_turn(
            &acp_rej,
            &ctx_builder_rej,
            "thread-reject",
            &cwd_str,
            cfg.clone(),
            roomie_lib::acp::OrchestratorMode::Plan,
            vec![ContentBlock::Text {
                text: "__orch_plan_once__".into(),
            }],
            None,
            None,
        )
        .expect("plan pause reject ok");
    assert_eq!(
        paused_rej,
        roomie_lib::acp::OrchestratorRunStatus::AwaitingPlanApproval
    );
    let plan_id_rej = events_rej
        .lock()
        .unwrap()
        .iter()
        .find_map(|e| match e {
            roomie_lib::acp::OrchestratorEvent::PlanReady { plan_id, .. } => Some(plan_id.clone()),
            _ => None,
        })
        .expect("plan_ready reject");
    assert!(orch_rej.reject_plan("thread-reject", &plan_id_rej));
    assert!(acp_rej
        .list_sessions()
        .unwrap()
        .iter()
        .all(|s| s.harness_id != "mock_exec"));
    acp_rej.shutdown_all();

    // Direct answer flow: no executor spawned.
    let (acp_dir, orch_dir, events_dir, ctx_builder_dir) =
        build_mock_orchestrator_manager(adapters);
    let dir_status = orch_dir
        .run_user_turn(
            &acp_dir,
            &ctx_builder_dir,
            "thread-direct",
            &cwd_str,
            cfg,
            roomie_lib::acp::OrchestratorMode::Build,
            vec![ContentBlock::Text {
                text: "__orch_direct_answer__".into(),
            }],
            None,
            None,
        )
        .expect("direct answer ok");
    assert_eq!(dir_status, roomie_lib::acp::OrchestratorRunStatus::Completed);
    assert!(events_dir.lock().unwrap().iter().all(|e| !matches!(
        e,
        roomie_lib::acp::OrchestratorEvent::PhaseStarted {
            role: roomie_lib::acp::OrchestratorRole::Executor,
            ..
        }
    )));
    acp_dir.shutdown_all();

    let _ = std::fs::remove_dir_all(&cwd);
}

#[test]
fn orchestrator_review_iteration_loop_and_max_iterations_cap() {
    let mock_bin = env!("CARGO_BIN_EXE_mock_acp_server").to_string();
    let cwd = std::env::temp_dir().join(format!("roomie-orch-iter-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&cwd).expect("cwd");
    let cwd_str = cwd.to_string_lossy().into_owned();

    let adapters = vec![
        roomie_lib::acp::CustomAdapterConfig {
            id: "mock_orch".into(),
            display_name: "Mock Orch".into(),
            command: mock_bin.clone(),
            args: vec![],
            env: BTreeMap::new(),
            resume_template: None,
        },
        roomie_lib::acp::CustomAdapterConfig {
            id: "mock_exec".into(),
            display_name: "Mock Exec".into(),
            command: mock_bin,
            args: vec![],
            env: BTreeMap::new(),
            resume_template: None,
        },
    ];

    // max_iterations = 5 -> 2 executor runs.
    let (acp, orch, events, ctx_builder) = build_mock_orchestrator_manager(adapters.clone());
    let cfg = roomie_lib::storage::OrchestratorConfig {
        enabled: true,
        orchestrator: roomie_lib::storage::OrchestratorRoleConfig {
            harness_id: "mock_orch".into(),
            model_id: "mock/orch".into(),
            reasoning: None,
        },
        executor: roomie_lib::storage::OrchestratorRoleConfig {
            harness_id: "mock_exec".into(),
            model_id: "mock/exec".into(),
            reasoning: None,
        },
        default_mode: "build".into(),
        max_iterations: 5,
    };
    let st = orch
        .run_user_turn(
            &acp,
            &ctx_builder,
            "thread-iter",
            &cwd_str,
            cfg.clone(),
            roomie_lib::acp::OrchestratorMode::Build,
            vec![ContentBlock::Text {
                text: "__orch_iterate_once__".into(),
            }],
            None,
            None,
        )
        .expect("iterate ok");
    assert_eq!(st, roomie_lib::acp::OrchestratorRunStatus::Completed);
    let exec_runs = events
        .lock()
        .unwrap()
        .iter()
        .filter(|e| {
            matches!(
                e,
                roomie_lib::acp::OrchestratorEvent::PhaseStarted {
                    role: roomie_lib::acp::OrchestratorRole::Executor,
                    ..
                }
            )
        })
        .count();
    assert_eq!(exec_runs, 2);

    // Probe harness options on a fresh (uncached) manager cleans up probe session
    // and caches both harness-default and per-model selections.
    let (acp_probe, _, _, ctx_builder_probe) =
        build_mock_orchestrator_manager(adapters.clone());
    let (ctx, ids) = ctx_builder_probe("mock_orch").unwrap();
    let probed_default = acp_probe
        .probe_harness_config_options("mock_orch", &ctx, &cwd, &ids, None, false)
        .expect("cold default probe ok");
    assert!(probed_default.iter().any(|o| o.id == "model"));
    assert!(probed_default.iter().any(|o| o.id == "thought_level"));

    let probed_exec = acp_probe
        .probe_harness_config_options("mock_orch", &ctx, &cwd, &ids, Some("mock/exec"), false)
        .expect("per-model probe ok");
    let model_opt = probed_exec
        .iter()
        .find(|o| o.id == "model")
        .expect("model option present");
    assert_eq!(model_opt.current_value, "mock/exec");

    // Subsequent call hits cache for the specific model without needing force_refresh.
    let cached_exec = acp_probe
        .probe_harness_config_options("mock_orch", &ctx, &cwd, &ids, Some("mock/exec"), false)
        .expect("cached per-model probe ok");
    assert_eq!(
        cached_exec
            .iter()
            .find(|o| o.id == "model")
            .map(|o| o.current_value.as_str()),
        Some("mock/exec")
    );

    // force_refresh clears cached entries and re-probes cleanly.
    let refreshed = acp_probe
        .probe_harness_config_options("mock_orch", &ctx, &cwd, &ids, None, true)
        .expect("force refresh probe ok");
    assert!(refreshed.iter().any(|o| o.id == "model"));
    assert!(refreshed.iter().any(|o| o.id == "thought_level"));
    acp_probe.shutdown_all();
    acp.shutdown_all();

    // max_iterations = 1 -> capped at 1 executor run.
    let (acp_cap, orch_cap, events_cap, ctx_builder_cap) =
        build_mock_orchestrator_manager(adapters);
    let mut cap_cfg = cfg;
    cap_cfg.max_iterations = 1;
    let st_cap = orch_cap
        .run_user_turn(
            &acp_cap,
            &ctx_builder_cap,
            "thread-cap",
            &cwd_str,
            cap_cfg,
            roomie_lib::acp::OrchestratorMode::Build,
            vec![ContentBlock::Text {
                text: "__orch_iterate_once__".into(),
            }],
            None,
            None,
        )
        .expect("cap ok");
    assert_eq!(st_cap, roomie_lib::acp::OrchestratorRunStatus::Completed);
    let cap_exec_runs = events_cap
        .lock()
        .unwrap()
        .iter()
        .filter(|e| {
            matches!(
                e,
                roomie_lib::acp::OrchestratorEvent::PhaseStarted {
                    role: roomie_lib::acp::OrchestratorRole::Executor,
                    ..
                }
            )
        })
        .count();
    assert_eq!(cap_exec_runs, 1);
    acp_cap.shutdown_all();

    let _ = std::fs::remove_dir_all(&cwd);
}
