import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Minus, Plus, RefreshCw, X } from "lucide-react";
import { CustomSelect } from "@/components/CustomSelect";
import { useModalFocusTrap } from "@/hooks/useModalFocusTrap";
import { useI18n } from "@/lib/i18n";
import { formatIpcError, ipc, isTauriRuntime } from "@/lib/ipc";
import { isReasoningOption } from "@/lib/orchestrator";
import type {
  ConfigOption,
  HarnessDescriptor,
  OrchestratorConfig,
  OrchestratorRoleConfig,
} from "@/types";
import { ORCHESTRATOR_HARNESS_ID } from "@/types";

interface OrchestratorConfigModalProps {
  config: OrchestratorConfig;
  harnesses: HarnessDescriptor[];
  cwd: string;
  onClose: () => void;
  onSave: (next: OrchestratorConfig) => Promise<void>;
}

interface RoleEditorProps {
  title: string;
  role: OrchestratorRoleConfig;
  harnesses: HarnessDescriptor[];
  cwd: string;
  onChange: (next: OrchestratorRoleConfig) => void;
}

function RoleEditor({ title, role, harnesses, cwd, onChange }: RoleEditorProps) {
  const { t } = useI18n();
  const [options, setOptions] = useState<ConfigOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const probeSeqRef = useRef(0);

  const runProbe = useCallback(
    async (harnessId: string, modelId?: string | null, forceRefresh = false) => {
      const seq = ++probeSeqRef.current;
      if (!harnessId || !isTauriRuntime()) {
        setOptions([]);
        setError(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const probed = await ipc.probeHarnessConfigOptions(
          harnessId,
          cwd,
          modelId || null,
          forceRefresh,
        );
        if (probeSeqRef.current === seq) {
          setOptions(probed);
        }
      } catch (err) {
        if (probeSeqRef.current === seq) {
          setError(formatIpcError(err));
          setOptions([]);
        }
      } finally {
        if (probeSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [cwd],
  );

  useEffect(() => {
    void runProbe(role.harnessId, role.modelId || null, false);
  }, [role.harnessId, runProbe]);

  const harnessChoices = useMemo(
    () => [
      { value: "", label: t.orchestrator.selectHarnessPlaceholder },
      ...harnesses.map((h) => ({
        value: h.id,
        label: h.available ? h.displayName : `${h.displayName} (N/A)`,
      })),
    ],
    [harnesses, t.orchestrator.selectHarnessPlaceholder],
  );

  const modelOption = useMemo(
    () => options.find((o) => o.category === "model" || o.id === "model"),
    [options],
  );

  const reasoningOption = useMemo(
    () => options.find((o) => isReasoningOption(o)),
    [options],
  );

  const modelChoices = useMemo(() => {
    const base = [{ value: "", label: t.orchestrator.modelDefault }];
    if (!modelOption) {
      if (role.modelId) {
        return [...base, { value: role.modelId, label: role.modelId }];
      }
      return base;
    }
    const items = modelOption.options.map((c) => ({
      value: c.value,
      label: c.label || c.value,
    }));
    if (role.modelId && !items.some((i) => i.value === role.modelId)) {
      items.unshift({ value: role.modelId, label: role.modelId });
    }
    return [...base, ...items];
  }, [modelOption, role.modelId, t.orchestrator.modelDefault]);

  const reasoningChoices = useMemo(() => {
    const base = [{ value: "", label: t.orchestrator.reasoningAuto }];
    if (!reasoningOption) return base;
    return [
      ...base,
      ...reasoningOption.options.map((c) => ({
        value: c.value,
        label: c.label || c.value,
      })),
    ];
  }, [reasoningOption, t.orchestrator.reasoningAuto]);

  return (
    <section className="orch-role-section">
      <div className="orch-role-head">
        <h3 className="orch-role-title">{title}</h3>
        {role.harnessId && (
          <button
            type="button"
            className="orch-refresh-btn"
            disabled={loading}
            aria-label={t.orchestrator.refreshModelsAriaLabel}
            title={t.orchestrator.refreshModelsAriaLabel}
            onClick={() => void runProbe(role.harnessId, role.modelId || null, true)}
          >
            <RefreshCw size={12} className={loading ? "spin" : undefined} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="orch-role-grid">
        <div className="orch-field">
          <label className="orch-field-label">{t.orchestrator.harnessLabel}</label>
          <CustomSelect
            className="text-input"
            ariaLabel={`${title} — ${t.orchestrator.harnessLabel}`}
            value={role.harnessId}
            options={harnessChoices}
            onChange={(nextHarnessId) => {
              onChange({
                harnessId: nextHarnessId,
                modelId: "",
                reasoning: null,
              });
            }}
          />
        </div>

        <div className="orch-field">
          <label className="orch-field-label">
            {t.orchestrator.modelLabel}
            {loading && (
              <span className="orch-loading-note"> · {t.orchestrator.loadingOptions}</span>
            )}
          </label>
          <CustomSelect
            className="text-input mono"
            menuClassName="mono"
            ariaLabel={`${title} — ${t.orchestrator.modelLabel}`}
            value={role.modelId}
            options={modelChoices}
            disabled={!role.harnessId || loading}
            onChange={(nextModelId) => {
              onChange({ ...role, modelId: nextModelId, reasoning: null });
              void runProbe(role.harnessId, nextModelId || null, false);
            }}
          />
        </div>

        <div className="orch-field">
          <label className="orch-field-label">{t.orchestrator.reasoningLabel}</label>
          <CustomSelect
            className="text-input"
            ariaLabel={`${title} — ${t.orchestrator.reasoningLabel}`}
            value={role.reasoning ?? ""}
            options={reasoningChoices}
            disabled={!role.harnessId || !reasoningOption || loading}
            onChange={(nextReasoning) => {
              onChange({
                ...role,
                reasoning: nextReasoning ? nextReasoning : null,
              });
            }}
          />
          {role.harnessId && !loading && !reasoningOption && !error && (
            <span className="orch-field-hint">
              {t.orchestrator.reasoningUnsupported}
            </span>
          )}
        </div>
      </div>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function OrchestratorConfigModal({
  config,
  harnesses,
  cwd,
  onClose,
  onSave,
}: OrchestratorConfigModalProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<OrchestratorConfig>(() => ({
    ...config,
    orchestrator: { ...config.orchestrator },
    executor: { ...config.executor },
  }));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useModalFocusTrap(dialogRef, { onEscape: onClose });

  const realHarnesses = useMemo(
    () => harnesses.filter((h) => h.id !== ORCHESTRATOR_HARNESS_ID),
    [harnesses],
  );

  const handleSave = async () => {
    setSaveError(null);
    setSaving(true);
    try {
      await onSave({
        ...draft,
        maxIterations: Math.max(1, Math.min(10, Math.round(draft.maxIterations || 5))),
      });
      onClose();
    } catch (err) {
      setSaveError(formatIpcError(err));
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="modal-backdrop"
      data-roomie-modal-open="true"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card orch-config-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="orch-config-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2 id="orch-config-title" className="modal-title">
              {t.orchestrator.modalTitle}
            </h2>
            <p className="modal-subtitle">{t.orchestrator.modalSubtitle}</p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label={t.orchestrator.cancelButton}
            onClick={onClose}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div className="orch-config-body">
          <RoleEditor
            title={t.orchestrator.roleOrchestrator}
            role={draft.orchestrator}
            harnesses={realHarnesses}
            cwd={cwd}
            onChange={(next) => setDraft((prev) => ({ ...prev, orchestrator: next }))}
          />

          <RoleEditor
            title={t.orchestrator.roleExecutor}
            role={draft.executor}
            harnesses={realHarnesses}
            cwd={cwd}
            onChange={(next) => setDraft((prev) => ({ ...prev, executor: next }))}
          />

          <div className="orch-meta-card">
            <div className="orch-meta-row">
              <label className="orch-field-label" htmlFor="orch-max-iterations">
                {t.orchestrator.maxIterationsLabel}
              </label>
              <div className="orch-stepper">
                <button
                  type="button"
                  className="orch-stepper-btn"
                  aria-label="-"
                  disabled={draft.maxIterations <= 1}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      maxIterations: Math.max(1, prev.maxIterations - 1),
                    }))
                  }
                >
                  <Minus size={12} aria-hidden="true" />
                </button>
                <input
                  id="orch-max-iterations"
                  type="number"
                  min={1}
                  max={10}
                  className="text-input mono orch-iterations-input"
                  value={draft.maxIterations}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      maxIterations: Math.max(
                        1,
                        Math.min(10, Number.parseInt(e.target.value, 10) || 1),
                      ),
                    }))
                  }
                />
                <button
                  type="button"
                  className="orch-stepper-btn"
                  aria-label="+"
                  disabled={draft.maxIterations >= 10}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      maxIterations: Math.min(10, prev.maxIterations + 1),
                    }))
                  }
                >
                  <Plus size={12} aria-hidden="true" />
                </button>
              </div>
            </div>

            <p className="orch-shared-perm-note">
              {t.orchestrator.sharedPermissionNote}
            </p>
          </div>

          {saveError && (
            <p className="form-error" role="alert">
              {saveError}
            </p>
          )}
        </div>

        <footer className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>
            {t.orchestrator.cancelButton}
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            {t.orchestrator.saveButton}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
