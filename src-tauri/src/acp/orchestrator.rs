//! Motore di orchestrazione cross-harness (`OrchestratorManager`).
//!
//! Coordina una sessione **Orchestratore** e una sessione **Esecutore** su ACP v1
//! (stesso harness o harness diversi), mantenendo un unico `PermissionProfile` globale:
//! - In modalità **`plan`**: l'orchestratore produce un piano (`submit_execution_plan`
//!   o blocco ```` ```roomie-plan ````) e si mette in pausa in attesa dell'approvazione utente.
//! - In modalità **`build`**: il piano viene auto-approvato e inoltrato subito all'esecutore.
//! - Al termine di ogni turno esecutore, l'orchestratore riceve un report compatto
//!   con output e diff/tool call e decide se chiudere o iterare (fino a `max_iterations`).

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::acp::adapters::AdapterContext;
use crate::acp::manager::AcpManager;
use crate::acp::orchestrator_mcp::{OrchestratorMcpBridge, SubmittedPlan};
use crate::acp::types::{AcpStreamEvent, ConfigOption, ContentBlock, ToolCallRecord, TurnUsage};
use crate::error::{AppError, AppResult};
use crate::storage::{OrchestratorConfig, OrchestratorRoleConfig, ORCHESTRATOR_HARNESS_ID};

pub const ORCHESTRATOR_EVENT: &str = "roomie://orchestrator-event";

const MAX_REVIEW_OUTPUT_CHARS: usize = 8000;
const MAX_REVIEW_DIFF_CHARS: usize = 1200;
const MAX_REVIEW_TOTAL_CHARS: usize = 16000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrchestratorRole {
    Orchestrator,
    Executor,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrchestratorPhase {
    Planning,
    Executing,
    Reviewing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrchestratorMode {
    Plan,
    Build,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrchestratorRunStatus {
    Completed,
    AwaitingPlanApproval,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OrchestratorEvent {
    #[serde(rename_all = "camelCase")]
    PhaseStarted {
        thread_id: String,
        run_id: String,
        role: OrchestratorRole,
        phase: OrchestratorPhase,
        iteration: u8,
        max_iterations: u8,
        harness_id: String,
        model_id: String,
        session_id: String,
    },
    #[serde(rename_all = "camelCase")]
    PhaseCompleted {
        thread_id: String,
        run_id: String,
        role: OrchestratorRole,
        phase: OrchestratorPhase,
        iteration: u8,
        stop_reason: String,
        duration_ms: u64,
        #[serde(default)]
        usage: Option<TurnUsage>,
    },
    #[serde(rename_all = "camelCase")]
    PlanReady {
        thread_id: String,
        run_id: String,
        plan_id: String,
        summary: String,
        plan: String,
        #[serde(default)]
        verification: Option<String>,
        iteration: u8,
        orchestrator_harness_id: String,
        orchestrator_model_id: String,
        executor_harness_id: String,
        executor_model_id: String,
    },
    #[serde(rename_all = "camelCase")]
    SessionsUpdated {
        thread_id: String,
        orchestrator_harness_id: String,
        orchestrator_session_id: String,
        executor_harness_id: String,
        #[serde(default)]
        executor_session_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    RunCompleted {
        thread_id: String,
        run_id: String,
        status: OrchestratorRunStatus,
        #[serde(default)]
        error: Option<String>,
    },
}

pub type OrchestratorEventSink = Arc<dyn Fn(OrchestratorEvent) + Send + Sync>;
pub type AdapterContextBuilder =
    Arc<dyn Fn(&str) -> AppResult<(AdapterContext, Vec<String>)> + Send + Sync>;

struct ActiveRun {
    run_id: String,
    cancelled: AtomicBool,
    current_target: Mutex<Option<(String, String)>>,
}

impl ActiveRun {
    fn new(run_id: String) -> Self {
        Self {
            run_id,
            cancelled: AtomicBool::new(false),
            current_target: Mutex::new(None),
        }
    }

    fn set_target(&self, harness_id: &str, session_id: &str) {
        if let Ok(mut guard) = self.current_target.lock() {
            *guard = Some((harness_id.to_string(), session_id.to_string()));
        }
    }

    fn clear_target(&self) {
        if let Ok(mut guard) = self.current_target.lock() {
            *guard = None;
        }
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }

    fn cancel(&self, acp: &AcpManager) {
        self.cancelled.store(true, Ordering::Release);
        let target = self.current_target.lock().ok().and_then(|g| g.clone());
        if let Some((hid, sid)) = target {
            let _ = acp.cancel_prompt(&hid, &sid);
        }
    }
}

#[derive(Clone)]
struct PendingPlan {
    plan_id: String,
    cwd: String,
    config: OrchestratorConfig,
    orchestrator_session_id: String,
    executor_session_id: Option<String>,
    submitted_plan: SubmittedPlan,
    iteration: u8,
    max_iterations: u8,
}

struct ActiveRunGuard<'a> {
    manager: &'a OrchestratorManager,
    thread_id: String,
    run_id: String,
    acp: &'a AcpManager,
    bridge: Option<Arc<OrchestratorMcpBridge>>,
    managed_sessions: Mutex<Vec<String>>,
}

impl<'a> ActiveRunGuard<'a> {
    fn track_managed(&self, sid: &str) {
        self.acp.mark_orchestrator_managed_session(sid);
        if let Ok(mut list) = self.managed_sessions.lock() {
            if !list.iter().any(|s| s == sid) {
                list.push(sid.to_string());
            }
        }
    }
}

impl Drop for ActiveRunGuard<'_> {
    fn drop(&mut self) {
        if let Some(ref bridge) = self.bridge {
            bridge.end_turn(&self.run_id);
        }
        if let Ok(list) = self.managed_sessions.lock() {
            for sid in list.iter() {
                self.acp.unregister_turn_observer(sid);
                self.acp.unmark_orchestrator_managed_session(sid);
            }
        }
        if let Ok(mut runs) = self.manager.active_runs.lock() {
            if runs
                .get(&self.thread_id)
                .is_some_and(|r| r.run_id == self.run_id)
            {
                runs.remove(&self.thread_id);
            }
        }
    }
}

pub struct OrchestratorManager {
    active_runs: Mutex<HashMap<String, Arc<ActiveRun>>>,
    pending_plans: Mutex<HashMap<String, PendingPlan>>,
    event_sink: Mutex<OrchestratorEventSink>,
}

impl Default for OrchestratorManager {
    fn default() -> Self {
        Self {
            active_runs: Mutex::new(HashMap::new()),
            pending_plans: Mutex::new(HashMap::new()),
            event_sink: Mutex::new(Arc::new(|_| {})),
        }
    }
}

impl OrchestratorManager {
    pub fn set_event_sink(&self, sink: OrchestratorEventSink) {
        if let Ok(mut guard) = self.event_sink.lock() {
            *guard = sink;
        }
    }

    fn emit(&self, event: OrchestratorEvent) {
        let sink = self
            .event_sink
            .lock()
            .map(|g| Arc::clone(&g))
            .unwrap_or_else(|_| Arc::new(|_| {}));
        sink(event);
    }

    fn register_run(&self, thread_id: &str) -> AppResult<Arc<ActiveRun>> {
        let mut runs = self
            .active_runs
            .lock()
            .map_err(|_| AppError::State("mutex active_runs orchestrator corrotto".into()))?;
        if runs.contains_key(thread_id) {
            return Err(AppError::Acp(format!(
                "L'orchestratore sta già eseguendo un turno per la chat '{thread_id}'."
            )));
        }
        let run = Arc::new(ActiveRun::new(format!("orch-{}", uuid::Uuid::new_v4())));
        runs.insert(thread_id.to_string(), Arc::clone(&run));
        Ok(run)
    }

    pub fn cancel_thread(&self, thread_id: &str, acp: &AcpManager) {
        if let Ok(mut pending) = self.pending_plans.lock() {
            pending.remove(thread_id);
        }
        let run = self
            .active_runs
            .lock()
            .ok()
            .and_then(|runs| runs.get(thread_id).cloned());
        if let Some(r) = run {
            r.cancel(acp);
        }
    }

    pub fn cancel_all(&self, acp: &AcpManager) {
        if let Ok(mut pending) = self.pending_plans.lock() {
            pending.clear();
        }
        let runs: Vec<Arc<ActiveRun>> = self
            .active_runs
            .lock()
            .ok()
            .map(|m| m.values().cloned().collect())
            .unwrap_or_default();
        for run in runs {
            run.cancel(acp);
        }
    }

    pub fn reject_plan(&self, thread_id: &str, plan_id: &str) -> bool {
        let Ok(mut pending) = self.pending_plans.lock() else {
            return false;
        };
        if pending
            .get(thread_id)
            .is_some_and(|p| p.plan_id == plan_id)
        {
            pending.remove(thread_id);
            true
        } else {
            false
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn run_user_turn(
        &self,
        acp: &AcpManager,
        ctx_builder: &AdapterContextBuilder,
        thread_id: &str,
        cwd: &str,
        config: OrchestratorConfig,
        mode: OrchestratorMode,
        mut prompt_blocks: Vec<ContentBlock>,
        existing_orchestrator_session_id: Option<&str>,
        existing_executor_session_id: Option<&str>,
    ) -> AppResult<OrchestratorRunStatus> {
        let config = config.normalized_and_validated()?;
        validate_role_config(&config.orchestrator, "orchestrator")?;
        validate_role_config(&config.executor, "executor")?;

        if let Ok(mut pending) = self.pending_plans.lock() {
            pending.remove(thread_id);
        }

        let run = self.register_run(thread_id)?;
        let bridge = acp.orchestrator_bridge();
        let guard = ActiveRunGuard {
            manager: self,
            thread_id: thread_id.to_string(),
            run_id: run.run_id.clone(),
            acp,
            bridge: bridge.clone(),
            managed_sessions: Mutex::new(Vec::new()),
        };

        let same_harness = config.orchestrator.harness_id == config.executor.harness_id;
        let max_iterations = config.max_iterations;

        let orch_session_id = match ensure_role_session(
            acp,
            ctx_builder,
            thread_id,
            Path::new(cwd),
            &config.orchestrator,
            existing_orchestrator_session_id,
            true,
        ) {
            Ok(sid) => sid,
            Err(err) => {
                self.emit(OrchestratorEvent::RunCompleted {
                    thread_id: thread_id.to_string(),
                    run_id: run.run_id.clone(),
                    status: OrchestratorRunStatus::Failed,
                    error: Some(err.to_string()),
                });
                return Err(err);
            }
        };
        guard.track_managed(&orch_session_id);

        let mut exec_session_id = existing_executor_session_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        self.emit(OrchestratorEvent::SessionsUpdated {
            thread_id: thread_id.to_string(),
            orchestrator_harness_id: config.orchestrator.harness_id.clone(),
            orchestrator_session_id: orch_session_id.clone(),
            executor_harness_id: config.executor.harness_id.clone(),
            executor_session_id: exec_session_id.clone(),
        });

        apply_role_config_options(acp, &config.orchestrator, &orch_session_id, same_harness);

        if let Some(ref b) = bridge {
            b.begin_turn(&run.run_id, thread_id);
        }

        let role_hint = build_orchestrator_planning_hint(&config, mode);
        prompt_blocks.insert(0, ContentBlock::Text { text: role_hint });

        let phase_started = Instant::now();
        run.set_target(&config.orchestrator.harness_id, &orch_session_id);
        self.emit(OrchestratorEvent::PhaseStarted {
            thread_id: thread_id.to_string(),
            run_id: run.run_id.clone(),
            role: OrchestratorRole::Orchestrator,
            phase: OrchestratorPhase::Planning,
            iteration: 1,
            max_iterations,
            harness_id: config.orchestrator.harness_id.clone(),
            model_id: effective_model_label(&config.orchestrator, acp, &orch_session_id),
            session_id: orch_session_id.clone(),
        });

        let planning_res =
            acp.send_prompt_blocks(&config.orchestrator.harness_id, &orch_session_id, prompt_blocks);
        run.clear_target();
        let duration_ms = phase_started.elapsed().as_millis().max(1) as u64;

        let (response_text, stop_reason, usage) = match planning_res {
            Ok(tuple) => tuple,
            Err(err) => {
                let status = if run.is_cancelled() || is_cancelled_error(&err.to_string()) {
                    OrchestratorRunStatus::Cancelled
                } else {
                    OrchestratorRunStatus::Failed
                };
                self.emit(OrchestratorEvent::RunCompleted {
                    thread_id: thread_id.to_string(),
                    run_id: run.run_id.clone(),
                    status,
                    error: if status == OrchestratorRunStatus::Failed {
                        Some(err.to_string())
                    } else {
                        None
                    },
                });
                return if status == OrchestratorRunStatus::Cancelled {
                    Ok(OrchestratorRunStatus::Cancelled)
                } else {
                    Err(err)
                };
            }
        };

        self.emit(OrchestratorEvent::PhaseCompleted {
            thread_id: thread_id.to_string(),
            run_id: run.run_id.clone(),
            role: OrchestratorRole::Orchestrator,
            phase: OrchestratorPhase::Planning,
            iteration: 1,
            stop_reason: stop_reason.clone(),
            duration_ms,
            usage,
        });

        if run.is_cancelled() || stop_reason.eq_ignore_ascii_case("cancelled") {
            self.emit(OrchestratorEvent::RunCompleted {
                thread_id: thread_id.to_string(),
                run_id: run.run_id.clone(),
                status: OrchestratorRunStatus::Cancelled,
                error: None,
            });
            return Ok(OrchestratorRunStatus::Cancelled);
        }

        let submitted_plan = bridge
            .as_ref()
            .and_then(|b| b.take_submitted_plan(&run.run_id))
            .or_else(|| extract_roomie_plan_block(&response_text));

        if let Some(ref b) = bridge {
            b.end_turn(&run.run_id);
        }

        let Some(initial_plan) = submitted_plan else {
            self.emit(OrchestratorEvent::RunCompleted {
                thread_id: thread_id.to_string(),
                run_id: run.run_id.clone(),
                status: OrchestratorRunStatus::Completed,
                error: None,
            });
            return Ok(OrchestratorRunStatus::Completed);
        };

        if mode == OrchestratorMode::Plan {
            let plan_id = format!("plan-{}", uuid::Uuid::new_v4());
            let orch_model = effective_model_label(&config.orchestrator, acp, &orch_session_id);
            let exec_model = config.executor.model_id.clone();
            if let Ok(mut pending) = self.pending_plans.lock() {
                pending.insert(
                    thread_id.to_string(),
                    PendingPlan {
                        plan_id: plan_id.clone(),
                        cwd: cwd.to_string(),
                        config: config.clone(),
                        orchestrator_session_id: orch_session_id,
                        executor_session_id: exec_session_id,
                        submitted_plan: initial_plan.clone(),
                        iteration: 1,
                        max_iterations,
                    },
                );
            }
            self.emit(OrchestratorEvent::PlanReady {
                thread_id: thread_id.to_string(),
                run_id: run.run_id.clone(),
                plan_id,
                summary: initial_plan.summary,
                plan: initial_plan.plan,
                verification: initial_plan.verification,
                iteration: 1,
                orchestrator_harness_id: config.orchestrator.harness_id,
                orchestrator_model_id: orch_model,
                executor_harness_id: config.executor.harness_id,
                executor_model_id: exec_model,
            });
            self.emit(OrchestratorEvent::RunCompleted {
                thread_id: thread_id.to_string(),
                run_id: run.run_id.clone(),
                status: OrchestratorRunStatus::AwaitingPlanApproval,
                error: None,
            });
            return Ok(OrchestratorRunStatus::AwaitingPlanApproval);
        }

        self.run_execute_and_review_loop(
            acp,
            ctx_builder,
            thread_id,
            cwd,
            &config,
            same_harness,
            &run,
            &guard,
            &orch_session_id,
            &mut exec_session_id,
            initial_plan,
            1,
            max_iterations,
        )
    }

    pub fn approve_plan_and_continue(
        &self,
        acp: &AcpManager,
        ctx_builder: &AdapterContextBuilder,
        thread_id: &str,
        plan_id: &str,
    ) -> AppResult<OrchestratorRunStatus> {
        let pending = {
            let mut map = self
                .pending_plans
                .lock()
                .map_err(|_| AppError::State("mutex pending_plans corrotto".into()))?;
            let Some(found) = map.get(thread_id) else {
                return Err(AppError::NotFound(
                    "Nessun piano in attesa di approvazione per questa chat.".into(),
                ));
            };
            if found.plan_id != plan_id {
                return Err(AppError::Validation(
                    "Il piano indicato non è più valido o è stato sostituito.".into(),
                ));
            }
            map.remove(thread_id)
                .ok_or_else(|| AppError::NotFound("Piano non trovato.".into()))?
        };

        let run = self.register_run(thread_id)?;
        let bridge = acp.orchestrator_bridge();
        let guard = ActiveRunGuard {
            manager: self,
            thread_id: thread_id.to_string(),
            run_id: run.run_id.clone(),
            acp,
            bridge,
            managed_sessions: Mutex::new(Vec::new()),
        };

        let orch_sid = match ensure_role_session(
            acp,
            ctx_builder,
            thread_id,
            Path::new(&pending.cwd),
            &pending.config.orchestrator,
            Some(&pending.orchestrator_session_id),
            true,
        ) {
            Ok(sid) => sid,
            Err(err) => {
                self.emit(OrchestratorEvent::RunCompleted {
                    thread_id: thread_id.to_string(),
                    run_id: run.run_id.clone(),
                    status: OrchestratorRunStatus::Failed,
                    error: Some(err.to_string()),
                });
                return Err(err);
            }
        };
        guard.track_managed(&orch_sid);

        let same_harness =
            pending.config.orchestrator.harness_id == pending.config.executor.harness_id;
        let mut exec_sid = pending.executor_session_id;

        self.run_execute_and_review_loop(
            acp,
            ctx_builder,
            thread_id,
            &pending.cwd,
            &pending.config,
            same_harness,
            &run,
            &guard,
            &orch_sid,
            &mut exec_sid,
            pending.submitted_plan,
            pending.iteration,
            pending.max_iterations,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn run_execute_and_review_loop(
        &self,
        acp: &AcpManager,
        ctx_builder: &AdapterContextBuilder,
        thread_id: &str,
        cwd: &str,
        config: &OrchestratorConfig,
        same_harness: bool,
        run: &Arc<ActiveRun>,
        guard: &ActiveRunGuard<'_>,
        orch_session_id: &str,
        exec_session_id: &mut Option<String>,
        mut current_plan: SubmittedPlan,
        start_iteration: u8,
        max_iterations: u8,
    ) -> AppResult<OrchestratorRunStatus> {
        let bridge = acp.orchestrator_bridge();
        let mut iteration = start_iteration.max(1);

        loop {
            if run.is_cancelled() {
                self.emit(OrchestratorEvent::RunCompleted {
                    thread_id: thread_id.to_string(),
                    run_id: run.run_id.clone(),
                    status: OrchestratorRunStatus::Cancelled,
                    error: None,
                });
                return Ok(OrchestratorRunStatus::Cancelled);
            }

            let resolved_exec_sid = match ensure_role_session(
                acp,
                ctx_builder,
                thread_id,
                Path::new(cwd),
                &config.executor,
                exec_session_id.as_deref(),
                false,
            ) {
                Ok(sid) => sid,
                Err(err) => {
                    self.emit(OrchestratorEvent::RunCompleted {
                        thread_id: thread_id.to_string(),
                        run_id: run.run_id.clone(),
                        status: OrchestratorRunStatus::Failed,
                        error: Some(err.to_string()),
                    });
                    return Err(err);
                }
            };
            if exec_session_id.as_deref() != Some(resolved_exec_sid.as_str()) {
                *exec_session_id = Some(resolved_exec_sid.clone());
                self.emit(OrchestratorEvent::SessionsUpdated {
                    thread_id: thread_id.to_string(),
                    orchestrator_harness_id: config.orchestrator.harness_id.clone(),
                    orchestrator_session_id: orch_session_id.to_string(),
                    executor_harness_id: config.executor.harness_id.clone(),
                    executor_session_id: Some(resolved_exec_sid.clone()),
                });
            }
            guard.track_managed(&resolved_exec_sid);

            if same_harness || iteration == start_iteration {
                apply_role_config_options(acp, &config.executor, &resolved_exec_sid, same_harness);
            }

            let captured_tools: Arc<Mutex<Vec<ToolCallRecord>>> = Arc::new(Mutex::new(Vec::new()));
            let tools_ref = Arc::clone(&captured_tools);
            acp.register_turn_observer(
                &resolved_exec_sid,
                Arc::new(move |ev: &AcpStreamEvent| {
                    if let AcpStreamEvent::ToolCallUpdate { tool_call, .. } = ev {
                        if let Ok(mut list) = tools_ref.lock() {
                            if let Some(existing) = list
                                .iter_mut()
                                .find(|t| t.tool_call_id == tool_call.tool_call_id)
                            {
                                *existing = tool_call.clone();
                            } else {
                                list.push(tool_call.clone());
                            }
                        }
                    }
                }),
            );

            let exec_prompt = build_executor_prompt(&current_plan, iteration, max_iterations);
            let exec_started = Instant::now();
            run.set_target(&config.executor.harness_id, &resolved_exec_sid);
            self.emit(OrchestratorEvent::PhaseStarted {
                thread_id: thread_id.to_string(),
                run_id: run.run_id.clone(),
                role: OrchestratorRole::Executor,
                phase: OrchestratorPhase::Executing,
                iteration,
                max_iterations,
                harness_id: config.executor.harness_id.clone(),
                model_id: effective_model_label(&config.executor, acp, &resolved_exec_sid),
                session_id: resolved_exec_sid.clone(),
            });

            let exec_res = acp.send_prompt_blocks(
                &config.executor.harness_id,
                &resolved_exec_sid,
                vec![ContentBlock::Text { text: exec_prompt }],
            );
            run.clear_target();
            acp.unregister_turn_observer(&resolved_exec_sid);
            let exec_duration_ms = exec_started.elapsed().as_millis().max(1) as u64;

            let (exec_text, exec_stop, exec_usage) = match exec_res {
                Ok(tuple) => tuple,
                Err(err) => {
                    let status = if run.is_cancelled() || is_cancelled_error(&err.to_string()) {
                        OrchestratorRunStatus::Cancelled
                    } else {
                        OrchestratorRunStatus::Failed
                    };
                    self.emit(OrchestratorEvent::RunCompleted {
                        thread_id: thread_id.to_string(),
                        run_id: run.run_id.clone(),
                        status,
                        error: if status == OrchestratorRunStatus::Failed {
                            Some(err.to_string())
                        } else {
                            None
                        },
                    });
                    return if status == OrchestratorRunStatus::Cancelled {
                        Ok(OrchestratorRunStatus::Cancelled)
                    } else {
                        Err(err)
                    };
                }
            };

            self.emit(OrchestratorEvent::PhaseCompleted {
                thread_id: thread_id.to_string(),
                run_id: run.run_id.clone(),
                role: OrchestratorRole::Executor,
                phase: OrchestratorPhase::Executing,
                iteration,
                stop_reason: exec_stop.clone(),
                duration_ms: exec_duration_ms,
                usage: exec_usage,
            });

            if run.is_cancelled() || exec_stop.eq_ignore_ascii_case("cancelled") {
                self.emit(OrchestratorEvent::RunCompleted {
                    thread_id: thread_id.to_string(),
                    run_id: run.run_id.clone(),
                    status: OrchestratorRunStatus::Cancelled,
                    error: None,
                });
                return Ok(OrchestratorRunStatus::Cancelled);
            }

            let tools_snapshot = captured_tools
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default();

            if same_harness {
                apply_role_config_options(acp, &config.orchestrator, orch_session_id, true);
            }

            let can_iterate_again = iteration < max_iterations;
            let review_prompt = build_review_prompt(
                &current_plan,
                &exec_text,
                &exec_stop,
                &tools_snapshot,
                iteration,
                max_iterations,
                can_iterate_again,
            );

            if let Some(ref b) = bridge {
                b.begin_turn(&run.run_id, thread_id);
            }

            let review_started = Instant::now();
            run.set_target(&config.orchestrator.harness_id, orch_session_id);
            self.emit(OrchestratorEvent::PhaseStarted {
                thread_id: thread_id.to_string(),
                run_id: run.run_id.clone(),
                role: OrchestratorRole::Orchestrator,
                phase: OrchestratorPhase::Reviewing,
                iteration,
                max_iterations,
                harness_id: config.orchestrator.harness_id.clone(),
                model_id: effective_model_label(&config.orchestrator, acp, orch_session_id),
                session_id: orch_session_id.to_string(),
            });

            let review_res = acp.send_prompt_blocks(
                &config.orchestrator.harness_id,
                orch_session_id,
                vec![ContentBlock::Text {
                    text: review_prompt,
                }],
            );
            run.clear_target();
            let review_duration_ms = review_started.elapsed().as_millis().max(1) as u64;

            let (review_text, review_stop, review_usage) = match review_res {
                Ok(tuple) => tuple,
                Err(err) => {
                    let status = if run.is_cancelled() || is_cancelled_error(&err.to_string()) {
                        OrchestratorRunStatus::Cancelled
                    } else {
                        OrchestratorRunStatus::Failed
                    };
                    self.emit(OrchestratorEvent::RunCompleted {
                        thread_id: thread_id.to_string(),
                        run_id: run.run_id.clone(),
                        status,
                        error: if status == OrchestratorRunStatus::Failed {
                            Some(err.to_string())
                        } else {
                            None
                        },
                    });
                    return if status == OrchestratorRunStatus::Cancelled {
                        Ok(OrchestratorRunStatus::Cancelled)
                    } else {
                        Err(err)
                    };
                }
            };

            self.emit(OrchestratorEvent::PhaseCompleted {
                thread_id: thread_id.to_string(),
                run_id: run.run_id.clone(),
                role: OrchestratorRole::Orchestrator,
                phase: OrchestratorPhase::Reviewing,
                iteration,
                stop_reason: review_stop.clone(),
                duration_ms: review_duration_ms,
                usage: review_usage,
            });

            if run.is_cancelled() || review_stop.eq_ignore_ascii_case("cancelled") {
                self.emit(OrchestratorEvent::RunCompleted {
                    thread_id: thread_id.to_string(),
                    run_id: run.run_id.clone(),
                    status: OrchestratorRunStatus::Cancelled,
                    error: None,
                });
                return Ok(OrchestratorRunStatus::Cancelled);
            }

            let followup_plan = bridge
                .as_ref()
                .and_then(|b| b.take_submitted_plan(&run.run_id))
                .or_else(|| extract_roomie_plan_block(&review_text));

            if let Some(ref b) = bridge {
                b.end_turn(&run.run_id);
            }

            if can_iterate_again {
                if let Some(next_plan) = followup_plan {
                    current_plan = next_plan;
                    iteration += 1;
                    continue;
                }
            }

            self.emit(OrchestratorEvent::RunCompleted {
                thread_id: thread_id.to_string(),
                run_id: run.run_id.clone(),
                status: OrchestratorRunStatus::Completed,
                error: None,
            });
            return Ok(OrchestratorRunStatus::Completed);
        }
    }
}

fn validate_role_config(role: &OrchestratorRoleConfig, label: &str) -> AppResult<()> {
    let hid = role.harness_id.trim();
    if hid.is_empty() {
        return Err(AppError::Validation(format!(
            "Configura l'harness per il ruolo '{label}' nelle impostazioni dell'orchestratore."
        )));
    }
    if hid.eq_ignore_ascii_case(ORCHESTRATOR_HARNESS_ID) {
        return Err(AppError::Validation(format!(
            "Il ruolo '{label}' non può usare '{ORCHESTRATOR_HARNESS_ID}' come harness."
        )));
    }
    Ok(())
}

fn is_cancelled_error(msg: &str) -> bool {
    let lower = msg.to_ascii_lowercase();
    lower.contains("cancelled") || lower.contains("canceled")
}

fn ensure_role_session(
    acp: &AcpManager,
    ctx_builder: &AdapterContextBuilder,
    thread_id: &str,
    cwd: &Path,
    role: &OrchestratorRoleConfig,
    existing_session_id: Option<&str>,
    include_orchestrator_mcp: bool,
) -> AppResult<String> {
    if let Some(sid) = existing_session_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Ok(info) = acp.get_session(sid) {
            if info.harness_id == role.harness_id && !info.disconnected {
                return Ok(sid.to_string());
            }
        }
    }

    let (ctx, injected_provider_ids) = ctx_builder(&role.harness_id)?;

    if let Some(sid) = existing_session_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Ok(resumed) = acp.resume_session_with_options(
            &role.harness_id,
            sid,
            &ctx,
            cwd,
            &injected_provider_ids,
            Some(thread_id),
            include_orchestrator_mcp,
        ) {
            return Ok(resumed.session_id);
        }
    }

    let created = acp.create_session_with_options(
        &role.harness_id,
        &ctx,
        cwd,
        &injected_provider_ids,
        Some(thread_id),
        include_orchestrator_mcp,
    )?;
    Ok(created.session_id)
}

fn is_reasoning_option(opt: &ConfigOption) -> bool {
    opt.category == "thought_level"
        || opt.id.contains("thought")
        || opt.id.contains("reason")
}

fn apply_role_config_options(
    acp: &AcpManager,
    role: &OrchestratorRoleConfig,
    session_id: &str,
    force: bool,
) {
    let options = acp.get_session_config_options(session_id);
    if options.is_empty() {
        return;
    }

    if !role.model_id.trim().is_empty() {
        if let Some(model_opt) = options
            .iter()
            .find(|o| o.category == "model" || o.id == "model")
        {
            if (force || model_opt.current_value != role.model_id)
                && model_opt.options.iter().any(|c| c.value == role.model_id)
            {
                let _ = acp.set_config_option(
                    &role.harness_id,
                    session_id,
                    &model_opt.id,
                    &role.model_id,
                );
            }
        }
    }

    if let Some(ref reasoning) = role.reasoning {
        let trimmed = reasoning.trim();
        if !trimmed.is_empty() {
            if let Some(reason_opt) = options.iter().find(|o| is_reasoning_option(o)) {
                if (force || reason_opt.current_value != trimmed)
                    && reason_opt.options.iter().any(|c| c.value == trimmed)
                {
                    let _ = acp.set_config_option(
                        &role.harness_id,
                        session_id,
                        &reason_opt.id,
                        trimmed,
                    );
                }
            }
        }
    }
}

fn effective_model_label(
    role: &OrchestratorRoleConfig,
    acp: &AcpManager,
    session_id: &str,
) -> String {
    if !role.model_id.trim().is_empty() {
        return role.model_id.trim().to_string();
    }
    acp.get_session_config_options(session_id)
        .into_iter()
        .find(|o| o.category == "model" || o.id == "model")
        .map(|o| o.current_value)
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| role.harness_id.clone())
}

fn build_orchestrator_planning_hint(config: &OrchestratorConfig, mode: OrchestratorMode) -> String {
    let mode_label = match mode {
        OrchestratorMode::Plan => "PLAN (the user will review and approve your plan before execution)",
        OrchestratorMode::Build => "BUILD (your submitted plan will be dispatched immediately to the executor)",
    };
    format!(
        "[roomie orchestrator]\n\
        You are the ORCHESTRATOR coordinating a separate EXECUTOR agent ({exec_h} / {exec_m}).\n\
        Current mode: {mode_label}.\n\
        Rules:\n\
        1. Do NOT modify repository files yourself — analyze, inspect, and plan only.\n\
        2. If the user's message is a simple question or clarification that needs no code/file changes, answer directly WITHOUT calling `submit_execution_plan`.\n\
        3. When implementation work is needed, submit an actionable plan using the MCP tool `submit_execution_plan` (`summary`, `plan`, optional `verification`), then end your turn immediately. If the MCP tool is unavailable, output a fenced block labeled `roomie-plan` containing the plan.\n\
        4. Write a concise explanation for the user alongside your plan.",
        exec_h = config.executor.harness_id,
        exec_m = if config.executor.model_id.trim().is_empty() {
            "default"
        } else {
            config.executor.model_id.trim()
        },
    )
}

fn build_executor_prompt(plan: &SubmittedPlan, iteration: u8, max_iterations: u8) -> String {
    let mut prompt = format!(
        "[roomie executor task — iteration {iteration}/{max_iterations}]\n\
        You are the EXECUTOR implementing a plan prepared by the orchestrator.\n\
        Summary: {}\n\n\
        ## Plan\n{}\n",
        plan.summary, plan.plan
    );
    if let Some(ref verification) = plan.verification {
        prompt.push_str(&format!("\n## Verification\n{verification}\n"));
    }
    prompt.push_str(
        "\nExecute the plan directly in the workspace, run the requested verification checks when applicable, and report clearly what you changed and what the checks showed.",
    );
    prompt
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let count = s.chars().count();
    if count <= max_chars {
        return s.to_string();
    }
    let truncated: String = s.chars().take(max_chars).collect();
    format!("{truncated}\n... [truncated]")
}

fn build_review_prompt(
    plan: &SubmittedPlan,
    exec_text: &str,
    exec_stop_reason: &str,
    tool_calls: &[ToolCallRecord],
    iteration: u8,
    max_iterations: u8,
    can_iterate_again: bool,
) -> String {
    let mut report = format!(
        "[roomie orchestrator review — iteration {iteration}/{max_iterations}]\n\
        The executor finished its turn (stopReason: `{exec_stop_reason}`).\n\
        Plan summary: {}\n\n\
        ### Executor output\n{}\n",
        plan.summary,
        truncate_chars(exec_text.trim(), MAX_REVIEW_OUTPUT_CHARS)
    );

    if !tool_calls.is_empty() {
        report.push_str("\n### Executor tool calls & diffs\n");
        for tc in tool_calls {
            report.push_str(&format!(
                "- **{}** (`{}`, status: `{:?}`)",
                tc.title, tc.kind, tc.status
            ));
            if let Some(ref cmd) = tc.command {
                report.push_str(&format!(" — `{}`", truncate_chars(cmd, 180)));
            }
            report.push('\n');
            if let Some(ref diff) = tc.diff {
                report.push_str(&format!(
                    "  Diff `{}`:\n```diff\n{}\n```\n",
                    diff.path,
                    truncate_chars(&diff.unified, MAX_REVIEW_DIFF_CHARS)
                ));
            }
            if report.len() >= MAX_REVIEW_TOTAL_CHARS {
                report.push_str("... [remaining tool calls omitted]\n");
                break;
            }
        }
    }

    if can_iterate_again {
        report.push_str(
            "\n### Next step\n\
            Review the executor's work carefully against the original request.\n\
            - If fixes or missing steps remain, call `submit_execution_plan` with a focused follow-up plan (or output a ```roomie-plan block) and end your turn immediately.\n\
            - If everything is complete and satisfactory, do NOT call `submit_execution_plan`; write a concise final summary for the user.",
        );
    } else {
        report.push_str(
            "\n### Next step\n\
            Maximum review iterations reached. Do NOT call `submit_execution_plan`; summarize the current state and any remaining items for the user.",
        );
    }

    truncate_chars(&report, MAX_REVIEW_TOTAL_CHARS + 1024)
}

/// Fallback testuale: estrae un blocco fenced ```` ```roomie-plan ```` (o 4 backtick)
/// quando l'harness non supporta o non chiama il tool MCP `submit_execution_plan`.
pub fn extract_roomie_plan_block(text: &str) -> Option<SubmittedPlan> {
    let mut fence_len: Option<usize> = None;
    let mut collected: Vec<&str> = Vec::new();

    for line in text.lines() {
        let trimmed = line.trim_start();
        if let Some(expected_len) = fence_len {
            let ticks = trimmed.bytes().take_while(|&b| b == b'`').count();
            if ticks >= expected_len && trimmed[ticks..].trim().is_empty() {
                break;
            }
            collected.push(line);
        } else {
            let ticks = trimmed.bytes().take_while(|&b| b == b'`').count();
            if ticks >= 3 {
                let info = trimmed[ticks..].trim().to_ascii_lowercase();
                if info == "roomie-plan" {
                    fence_len = Some(ticks);
                }
            }
        }
    }

    fence_len?;
    let body = collected.join("\n").trim().to_string();
    if body.is_empty() {
        return None;
    }

    let mut summary = String::new();
    let mut verification_lines: Vec<String> = Vec::new();
    let mut plan_lines: Vec<String> = Vec::new();
    let mut in_verification = false;

    for line in body.lines() {
        let lower = line.trim().to_ascii_lowercase();
        if summary.is_empty() && lower.starts_with("summary:") {
            summary = line.split_once(':').map(|(_, v)| v.trim()).unwrap_or("").to_string();
            continue;
        }
        if lower == "## verification" || lower == "verification:" {
            in_verification = true;
            continue;
        }
        if in_verification {
            verification_lines.push(line.to_string());
        } else {
            plan_lines.push(line.to_string());
        }
    }

    let plan = plan_lines.join("\n").trim().to_string();
    if plan.is_empty() {
        return None;
    }
    if summary.is_empty() {
        summary = plan
            .lines()
            .next()
            .unwrap_or("Execution plan")
            .trim_start_matches('#')
            .trim()
            .chars()
            .take(160)
            .collect();
    }
    let verification = {
        let v = verification_lines.join("\n").trim().to_string();
        if v.is_empty() {
            None
        } else {
            Some(v)
        }
    };

    Some(SubmittedPlan {
        summary,
        plan,
        verification,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_roomie_plan_block_parses_summary_and_verification() {
        let sample = "I analyzed the code.\n\n```roomie-plan\nSummary: Add greeting helper\n1. Create src/greet.ts\n2. Export greet()\n\n## Verification\nnpm test\n```\n";
        let plan = extract_roomie_plan_block(sample).expect("plan should parse");
        assert_eq!(plan.summary, "Add greeting helper");
        assert_eq!(plan.plan, "1. Create src/greet.ts\n2. Export greet()");
        assert_eq!(plan.verification.as_deref(), Some("npm test"));
    }

    #[test]
    fn extract_roomie_plan_block_returns_none_without_fence() {
        assert!(extract_roomie_plan_block("Just a normal answer.").is_none());
    }
}
