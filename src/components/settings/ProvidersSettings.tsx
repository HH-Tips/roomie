import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  FlaskConical,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { CustomSelect } from "@/components/CustomSelect";
import {
  formatContextShort,
  SettingsGroup,
  Toggle,
} from "@/components/settings/SettingsPrimitives";
import { formatMessage, useI18n } from "@/lib/i18n";
import { formatIpcError, ipc, isTauriRuntime } from "@/lib/ipc";
import { buildProviderEnvVarName, validateProviderBaseUrl } from "@/lib/security";
import type {
  AgenticSmokeTestResult,
  CustomProviderConfig,
  LocalDiscoveryCandidate,
  ProviderProtocol,
  SaveProviderResponse,
} from "@/types";

interface ProvidersSettingsProps {
  providers: CustomProviderConfig[];
  onAddProvider: (
    provider: CustomProviderConfig,
    apiKey: string,
  ) => Promise<SaveProviderResponse>;
  onRefreshProviderModels: (providerId: string) => Promise<SaveProviderResponse>;
  onSetProviderModelsEnabled: (
    providerId: string,
    modelIds: string[],
    enabled: boolean,
  ) => Promise<void>;
  onDeleteProvider: (providerId: string, secretRef: string) => Promise<void>;
}

export function ProvidersSettings({
  providers,
  onAddProvider,
  onRefreshProviderModels,
  onSetProviderModelsEnabled,
  onDeleteProvider,
}: ProvidersSettingsProps) {
  const { language, t } = useI18n();
  const [pId, setPId] = useState("");
  const [pName, setPName] = useState("");
  const [pProtocol, setPProtocol] = useState<ProviderProtocol>("openai-compatible");
  const [pBaseUrl, setPBaseUrl] = useState("https://api.openai.com/v1");
  const [pModelId, setPModelId] = useState("");
  const [pApiKey, setPApiKey] = useState("");
  const [pError, setPError] = useState<string | null>(null);
  const [pNotice, setPNotice] = useState<string | null>(null);
  const [savingProvider, setSavingProvider] = useState(false);
  const [refreshingProviderId, setRefreshingProviderId] = useState<string | null>(null);
  const [testingAgenticId, setTestingAgenticId] = useState<string | null>(null);
  const [agenticResultByProvider, setAgenticResultByProvider] = useState<
    Record<string, AgenticSmokeTestResult | { error: string }>
  >({});
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>({});
  const [providerModelFilter, setProviderModelFilter] = useState<Record<string, string>>({});
  const [localCandidates, setLocalCandidates] = useState<LocalDiscoveryCandidate[]>([]);
  const [scanningLocal, setScanningLocal] = useState(false);

  const handleScanLocal = async () => {
    setScanningLocal(true);
    setPError(null);
    try {
      const results = await ipc.discoverLocalProviders();
      setLocalCandidates(results);
    } catch (err) {
      setPError(formatIpcError(err));
    } finally {
      setScanningLocal(false);
    }
  };

  const handleDeleteProviderClick = async (providerId: string, secretRef: string) => {
    setPError(null);
    setPNotice(null);
    try {
      await onDeleteProvider(providerId, secretRef);
    } catch (err) {
      setPError(formatIpcError(err));
    }
  };

  const handleSaveProvider = async () => {
    setPError(null);
    setPNotice(null);

    const trimmedId = pId.trim();
    if (!trimmedId || !/^[a-zA-Z0-9_-]+$/.test(trimmedId)) {
      setPError(t.settings.providers.idInvalidError);
      return;
    }
    if (!pName.trim()) {
      setPError(t.settings.providers.nameRequiredError);
      return;
    }
    const urlError = validateProviderBaseUrl(pProtocol, pBaseUrl, language);
    if (urlError) {
      setPError(urlError);
      return;
    }

    const secretRef = `provider:${trimmedId}`;
    const nextProvider: CustomProviderConfig = {
      id: trimmedId,
      displayName: pName.trim(),
      protocol: pProtocol,
      baseUrl: pBaseUrl.trim().replace(/\/+$/, ""),
      models: pModelId.trim()
        ? [
            {
              id: pModelId.trim(),
              label: pModelId.trim(),
              supportsImages: false,
              pinned: true,
              enabled: true,
            },
          ]
        : [],
      secretRef,
      hasSecret: Boolean(pApiKey.trim()),
    };

    setSavingProvider(true);
    try {
      const res = await onAddProvider(nextProvider, pApiKey);
      setPApiKey("");
      setPId("");
      setPName("");
      setPModelId("");
      const envHint = `{env:${buildProviderEnvVarName(nextProvider.id)}}`;
      if (res.fetchWarning) {
        setPNotice(
          formatMessage(t.settings.providers.savedWithWarning, {
            id: nextProvider.id,
            envHint,
            warning: res.fetchWarning,
          }),
        );
      } else {
        setPNotice(
          formatMessage(t.settings.providers.savedAndImported, {
            id: nextProvider.id,
            count: res.importedCount,
            envHint,
          }),
        );
      }
    } catch (err) {
      setPError(
        formatIpcError(err) || t.settings.providers.validationFallbackError,
      );
    } finally {
      setSavingProvider(false);
    }
  };

  const handleRefreshProvider = async (providerId: string) => {
    setRefreshingProviderId(providerId);
    setPError(null);
    setPNotice(null);
    try {
      const res = await onRefreshProviderModels(providerId);
      setPNotice(
        res.fetchWarning
          ? res.fetchWarning
          : formatMessage(t.settings.providers.refreshedModels, {
              id: providerId,
              count: res.importedCount,
            }),
      );
    } catch (err) {
      setPError(formatIpcError(err));
    } finally {
      setRefreshingProviderId(null);
    }
  };

  const handleTestAgentic = async (providerId: string, modelId?: string) => {
    setTestingAgenticId(providerId);
    try {
      const res = await ipc.testProviderAgentic(providerId, modelId);
      setAgenticResultByProvider((prev) => ({ ...prev, [providerId]: res }));
    } catch (err) {
      setAgenticResultByProvider((prev) => ({
        ...prev,
        [providerId]: { error: formatIpcError(err) },
      }));
    } finally {
      setTestingAgenticId(null);
    }
  };

  return (
    <div className="settings-stack">
      <header className="settings-section-header">
        <h2 className="settings-section-title">{t.settings.sections.providers}</h2>
        <p className="settings-intro">{t.settings.providers.intro}</p>
      </header>

      <SettingsGroup title={t.settings.providers.groupTitle}>
        {providers.length === 0 ? (
          <div className="settings-row">
            <div className="setting-desc">{t.settings.providers.empty}</div>
          </div>
        ) : (
          providers.map((p) => {
            const isExpanded = Boolean(expandedProviders[p.id]);
            const enabledCount = p.models.filter((m) => m.enabled !== false).length;
            const totalCount = p.models.length;
            const query = (providerModelFilter[p.id] ?? "").trim().toLowerCase();
            const filteredModels = query
              ? p.models.filter(
                  (m) =>
                    m.id.toLowerCase().includes(query) ||
                    m.label.toLowerCase().includes(query),
                )
              : p.models;
            const isRefreshing = refreshingProviderId === p.id;

            return (
              <div key={p.id} className="settings-row stacked">
                <div className="settings-row-head">
                  <div className="settings-row-label">
                    <div className="setting-title">
                      {p.displayName} <span className="mono-muted">({p.id})</span>
                    </div>
                    <div className="setting-desc">
                      <code>{p.baseUrl}</code> · {p.protocol}
                    </div>
                  </div>
                  <div className="provider-actions">
                    <span className="cap-badge accent">
                      {formatMessage(t.settings.providers.modelsCount, {
                        enabled: enabledCount,
                        total: totalCount,
                      })}
                    </span>
                    <span className="cap-badge">
                      <KeyRound size={11} aria-hidden="true" />
                      {p.hasSecret
                        ? t.settings.providers.keySaved
                        : t.settings.providers.noKey}
                    </span>
                    {isTauriRuntime() && totalCount > 0 && (
                      <button
                        type="button"
                        className="btn-secondary is-compact"
                        disabled={testingAgenticId === p.id}
                        title={t.settings.providers.testAgenticTitle}
                        onClick={() => void handleTestAgentic(p.id)}
                      >
                        <FlaskConical size={12} aria-hidden="true" />
                        <span>
                          {testingAgenticId === p.id
                            ? t.settings.providers.testingAgentic
                            : t.settings.providers.testAgentic}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="ctrl-btn icon-only"
                      style={{ width: 28, height: 28 }}
                      disabled={isRefreshing}
                      aria-label={formatMessage(t.settings.providers.refreshAriaLabel, {
                        name: p.displayName,
                      })}
                      title={t.settings.providers.refreshTitle}
                      onClick={() => void handleRefreshProvider(p.id)}
                    >
                      <RefreshCw
                        size={13}
                        className={isRefreshing ? "spin" : undefined}
                        aria-hidden="true"
                      />
                    </button>
                    {totalCount > 0 && (
                      <button
                        type="button"
                        className="ctrl-btn icon-only"
                        style={{ width: 28, height: 28 }}
                        aria-expanded={isExpanded}
                        aria-label={formatMessage(
                          isExpanded
                            ? t.settings.providers.hideModelsAriaLabel
                            : t.settings.providers.showModelsAriaLabel,
                          { name: p.displayName },
                        )}
                        title={
                          isExpanded
                            ? t.settings.providers.collapseModelsTitle
                            : t.settings.providers.manageModelsTitle
                        }
                        onClick={() =>
                          setExpandedProviders((prev) => ({
                            ...prev,
                            [p.id]: !prev[p.id],
                          }))
                        }
                      >
                        {isExpanded ? (
                          <ChevronUp size={14} aria-hidden="true" />
                        ) : (
                          <ChevronDown size={14} aria-hidden="true" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      className="ctrl-btn icon-only"
                      style={{ width: 28, height: 28 }}
                      aria-label={formatMessage(
                        t.settings.providers.removeProviderAriaLabel,
                        { name: p.displayName },
                      )}
                      title={t.settings.providers.removeProviderTitle}
                      onClick={() => void handleDeleteProviderClick(p.id, p.secretRef)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {agenticResultByProvider[p.id] && (() => {
                  const res = agenticResultByProvider[p.id];
                  if ("error" in res) {
                    return (
                      <div className="inline-error" role="alert">
                        <ShieldAlert size={12} aria-hidden="true" />
                        <span>{res.error}</span>
                      </div>
                    );
                  }
                  return (
                    <div className={res.ok ? "inline-ok" : "setting-desc"}>
                      {res.summary} · <code>{res.modelId}</code> · {res.latencyMs}ms
                    </div>
                  );
                })()}

                {isExpanded && totalCount > 0 && (
                  <div className="provider-models-panel">
                    <div className="provider-models-toolbar">
                      <div className="provider-models-search">
                        <Search size={12} aria-hidden="true" />
                        <input
                          type="text"
                          placeholder={t.settings.providers.filterModelsPlaceholder}
                          aria-label={formatMessage(
                            t.settings.providers.filterModelsAriaLabel,
                            { name: p.displayName },
                          )}
                          value={providerModelFilter[p.id] ?? ""}
                          onChange={(e) =>
                            setProviderModelFilter((prev) => ({
                              ...prev,
                              [p.id]: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <button
                        type="button"
                        className="btn-secondary is-compact"
                        disabled={filteredModels.length === 0}
                        onClick={() =>
                          void onSetProviderModelsEnabled(
                            p.id,
                            filteredModels.map((m) => m.id),
                            true,
                          )
                        }
                      >
                        {t.settings.providers.enableAll}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary is-compact"
                        disabled={filteredModels.length === 0}
                        onClick={() =>
                          void onSetProviderModelsEnabled(
                            p.id,
                            filteredModels.map((m) => m.id),
                            false,
                          )
                        }
                      >
                        {t.settings.providers.disableAll}
                      </button>
                    </div>

                    <div className="provider-models-list">
                      {filteredModels.length === 0 ? (
                        <div className="setting-desc" style={{ padding: "8px 10px" }}>
                          {t.settings.providers.noModelsMatch}
                        </div>
                      ) : (
                        filteredModels.map((m) => {
                          const ctxLabel = formatContextShort(m.contextLimit);
                          const isEnabled = m.enabled !== false;
                          return (
                            <div key={m.id} className="provider-model-row">
                              <div className="provider-model-meta">
                                <span className="provider-model-id" title={m.id}>
                                  {m.label || m.id}
                                </span>
                                {m.label && m.label !== m.id && (
                                  <span className="mono-muted" title={m.id}>
                                    {m.id}
                                  </span>
                                )}
                              </div>
                              <div className="provider-model-badges">
                                {ctxLabel && (
                                  <span className="cap-badge">{ctxLabel}</span>
                                )}
                                {m.supportsImages && (
                                  <span
                                    className="cap-badge"
                                    title={t.settings.providers.supportsImagesTitle}
                                  >
                                    <Eye size={10} aria-hidden="true" />
                                    Vision
                                  </span>
                                )}
                                <Toggle
                                  compact
                                  label={formatMessage(
                                    t.settings.providers.injectModelAriaLabel,
                                    { id: m.id },
                                  )}
                                  checked={isEnabled}
                                  onChange={(next) =>
                                    void onSetProviderModelsEnabled(p.id, [m.id], next)
                                  }
                                />
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </SettingsGroup>

      {isTauriRuntime() && (
        <SettingsGroup title={t.settings.providers.localDiscoveryTitle}>
          <div className="settings-row stacked">
            <div className="settings-row-head">
              <div className="setting-desc">{t.settings.providers.localDiscoveryDesc}</div>
              <button
                type="button"
                className="btn-secondary is-compact"
                disabled={scanningLocal}
                onClick={() => void handleScanLocal()}
              >
                <RefreshCw
                  size={12}
                  className={scanningLocal ? "composer-ptt-spin" : undefined}
                  aria-hidden="true"
                />
                <span>
                  {scanningLocal
                    ? t.settings.providers.scanningLocalBtn
                    : t.settings.providers.scanLocalBtn}
                </span>
              </button>
            </div>
            {localCandidates.length > 0 && (
              <div className="provider-model-list" style={{ marginTop: 8 }}>
                {localCandidates.map((c) => (
                  <div key={c.id} className="settings-row-head" style={{ padding: "4px 0" }}>
                    <div className="settings-row-label">
                      <span className="setting-title">{c.label}</span>
                      <span className="setting-desc">
                        <code>{c.baseUrl}</code>
                      </span>
                    </div>
                    <div className="provider-actions">
                      <span className={`cap-badge${c.reachable ? " accent" : ""}`}>
                        {c.reachable
                          ? t.settings.providers.localOnline
                          : t.settings.providers.localOffline}
                      </span>
                      <button
                        type="button"
                        className="btn-secondary is-compact"
                        onClick={() => {
                          setPId(c.id);
                          setPName(c.label);
                          setPProtocol(c.protocol);
                          setPBaseUrl(c.baseUrl);
                        }}
                      >
                        {t.settings.providers.useLocalBtn}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </SettingsGroup>
      )}

      <SettingsGroup title={t.settings.providers.addGroupTitle}>
        <div className="settings-row stacked">
          <div className="form-grid-2">
            <input
              type="text"
              className="text-input mono"
              placeholder={t.settings.providers.idPlaceholder}
              aria-label={t.settings.providers.idAriaLabel}
              value={pId}
              onChange={(e) => setPId(e.target.value)}
            />
            <input
              type="text"
              className="text-input"
              placeholder={t.settings.providers.displayNamePlaceholder}
              aria-label={t.settings.providers.displayNameAriaLabel}
              value={pName}
              onChange={(e) => setPName(e.target.value)}
            />
            <CustomSelect
              className="text-input"
              ariaLabel={t.settings.providers.protocolAriaLabel}
              value={pProtocol}
              options={[
                { value: "openai-compatible", label: "OpenAI-compatible" },
                { value: "anthropic-compatible", label: "Anthropic-compatible (/v1)" },
              ]}
              onChange={(next) => setPProtocol(next as ProviderProtocol)}
            />
            <input
              type="text"
              className="text-input mono"
              placeholder="https://api.example.com/v1"
              aria-label="Base URL"
              value={pBaseUrl}
              onChange={(e) => setPBaseUrl(e.target.value)}
            />
            <input
              type="text"
              className="text-input mono"
              placeholder={t.settings.providers.manualModelPlaceholder}
              aria-label={t.settings.providers.manualModelAriaLabel}
              value={pModelId}
              onChange={(e) => setPModelId(e.target.value)}
            />
            <input
              type="password"
              className="text-input mono"
              placeholder={t.settings.providers.apiKeyPlaceholder}
              aria-label={t.settings.providers.apiKeyAriaLabel}
              value={pApiKey}
              autoComplete="off"
              onChange={(e) => setPApiKey(e.target.value)}
            />
          </div>

          {pError && (
            <div className="inline-error" role="alert">
              <ShieldAlert size={13} aria-hidden="true" />
              <span>{pError}</span>
            </div>
          )}
          {pNotice && <div className="inline-ok">{pNotice}</div>}

          <div>
            <button
              type="button"
              className="btn-primary"
              disabled={savingProvider}
              onClick={() => void handleSaveProvider()}
            >
              <Plus size={14} aria-hidden="true" />
              <span>
                {savingProvider
                  ? t.settings.providers.saving
                  : t.settings.providers.saveAndImport}
              </span>
            </button>
          </div>
        </div>
      </SettingsGroup>
    </div>
  );
}
