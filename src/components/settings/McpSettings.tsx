import { lazy, Suspense, useState } from "react";
import { Plus, ShieldAlert, Trash2 } from "lucide-react";
import { CustomSelect } from "@/components/CustomSelect";
import {
  SettingsGroup,
  Toggle,
} from "@/components/settings/SettingsPrimitives";
import { parseCommandArgs } from "@/lib/commandArgs";
import { formatMessage, useI18n } from "@/lib/i18n";
import { formatIpcError } from "@/lib/ipc";
import type { McpServerConfig, McpServerTransport, SkillsOverview } from "@/types";

const McpDeleteModal = lazy(() =>
  import("@/components/McpDeleteModal").then((m) => ({
    default: m.McpDeleteModal,
  })),
);

interface McpSettingsProps {
  mcpServers: McpServerConfig[];
  skillsOverview: SkillsOverview;
  onOpenSkills: () => void;
  onSaveMcpServer: (server: McpServerConfig) => Promise<McpServerConfig[]>;
  onSetMcpServerEnabled: (id: string, enabled: boolean) => Promise<void>;
  onDeleteMcpServer: (id: string) => Promise<void>;
}

export function McpSettings({
  mcpServers,
  skillsOverview,
  onOpenSkills,
  onSaveMcpServer,
  onSetMcpServerEnabled,
  onDeleteMcpServer,
}: McpSettingsProps) {
  const { t } = useI18n();
  const [mcpId, setMcpId] = useState("");
  const [mcpTransport, setMcpTransport] = useState<McpServerTransport>("stdio");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpEnvText, setMcpEnvText] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpHeadersText, setMcpHeadersText] = useState("");
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpNotice, setMcpNotice] = useState<string | null>(null);
  const [savingMcp, setSavingMcp] = useState(false);
  const [mcpToDelete, setMcpToDelete] = useState<McpServerConfig | null>(null);
  const [deletingMcpId, setDeletingMcpId] = useState<string | null>(null);

  const handleToggleMcpEnabled = async (id: string, enabled: boolean) => {
    setMcpError(null);
    setMcpNotice(null);
    try {
      await onSetMcpServerEnabled(id, enabled);
    } catch (err) {
      setMcpError(formatIpcError(err));
    }
  };

  const handleConfirmDeleteMcp = async () => {
    if (!mcpToDelete) return;
    setMcpError(null);
    setDeletingMcpId(mcpToDelete.id);
    try {
      await onDeleteMcpServer(mcpToDelete.id);
      setMcpToDelete(null);
    } catch (err) {
      setMcpError(formatIpcError(err));
      setMcpToDelete(null);
    } finally {
      setDeletingMcpId(null);
    }
  };

  const handleSaveMcp = async () => {
    setMcpError(null);
    setMcpNotice(null);

    const trimmedId = mcpId.trim();
    if (!trimmedId || !/^[a-zA-Z0-9_-]+$/.test(trimmedId)) {
      setMcpError(t.settings.mcp.idInvalidError);
      return;
    }
    const lowerId = trimmedId.toLowerCase();
    if (lowerId === "roomie-screen" || lowerId === "roomie-skills") {
      setMcpError(t.settings.mcp.reservedIdError);
      return;
    }

    const env: Record<string, string> = {};
    const headers: Record<string, string> = {};
    let parsedArgs: string[] = [];

    if (mcpTransport === "stdio") {
      if (!mcpCommand.trim()) {
        setMcpError(t.settings.mcp.stdioCommandRequiredError);
        return;
      }
      try {
        parsedArgs = parseCommandArgs(mcpArgs);
      } catch (err) {
        setMcpError(formatIpcError(err));
        return;
      }
      for (const line of mcpEnvText.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx <= 0) {
          setMcpError(
            formatMessage(t.settings.mcp.invalidEnvLineError, { line: trimmed }),
          );
          return;
        }
        const key = trimmed.slice(0, eqIdx).trim();
        const value = trimmed.slice(eqIdx + 1).trim();
        env[key] = value;
      }
    } else {
      const trimmedUrl = mcpUrl.trim();
      if (!trimmedUrl.startsWith("http://") && !trimmedUrl.startsWith("https://")) {
        setMcpError(t.settings.mcp.httpUrlInvalidError);
        return;
      }
      for (const line of mcpHeadersText.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const colonIdx = trimmed.indexOf(":");
        if (colonIdx <= 0) {
          setMcpError(
            formatMessage(t.settings.mcp.invalidHeaderLineError, { line: trimmed }),
          );
          return;
        }
        const key = trimmed.slice(0, colonIdx).trim();
        const value = trimmed.slice(colonIdx + 1).trim();
        headers[key] = value;
      }
    }

    const nextServer: McpServerConfig = {
      id: trimmedId,
      transport: mcpTransport,
      enabled: true,
      command: mcpTransport === "stdio" ? mcpCommand.trim() : null,
      args: parsedArgs,
      env,
      url: mcpTransport === "http" ? mcpUrl.trim() : null,
      headers,
    };

    setSavingMcp(true);
    try {
      await onSaveMcpServer(nextServer);
      setMcpId("");
      setMcpCommand("");
      setMcpArgs("");
      setMcpEnvText("");
      setMcpUrl("");
      setMcpHeadersText("");
      setMcpNotice(
        formatMessage(t.settings.mcp.savedNotice, { id: nextServer.id }),
      );
    } catch (err) {
      setMcpError(formatIpcError(err));
    } finally {
      setSavingMcp(false);
    }
  };

  return (
    <>
      <div className="settings-stack">
        <header className="settings-section-header">
          <h2 className="settings-section-title">{t.settings.sections.mcp}</h2>
          <p className="settings-intro">
            {t.settings.mcp.introPrefix} <code>config.toml</code>
            {t.settings.mcp.introSuffix}
          </p>
        </header>

        <SettingsGroup title={t.settings.mcp.roomieGroupTitle}>
          <div className="settings-row">
            <div className="settings-row-label">
              <div className="setting-title">
                roomie-screen <span className="mono-muted">(capture_screen)</span>
              </div>
              <div className="setting-desc">{t.settings.mcp.screenDesc}</div>
            </div>
            <div className="provider-actions">
              <span className="cap-badge accent">{t.common.defaultBadge}</span>
              <span className="cap-badge">HTTP / stdio</span>
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-label">
              <div className="setting-title">
                roomie-skills{" "}
                <span className="mono-muted">
                  (list_skills, read_skill, create_skill, update_skill, delete_skill)
                </span>
              </div>
              <div className="setting-desc">
                {t.settings.mcp.skillsDescPrefix}
                <code>SKILL.md</code>
                {t.settings.mcp.skillsDescSuffix}
              </div>
            </div>
            <div className="provider-actions">
              <span className="cap-badge accent">
                {formatMessage(t.settings.mcp.activeCount, {
                  enabled: skillsOverview.skills.filter((s) => s.enabled).length,
                  total: skillsOverview.skills.length,
                })}
              </span>
              <button
                type="button"
                className="btn-secondary is-compact"
                onClick={onOpenSkills}
              >
                {t.settings.mcp.manage}
              </button>
            </div>
          </div>
        </SettingsGroup>

        <hr className="settings-divider" aria-hidden="true" />

        <SettingsGroup title={t.settings.mcp.userGroupTitle}>
          {mcpServers.length === 0 ? (
            <div className="settings-row">
              <div className="setting-desc">{t.settings.mcp.empty}</div>
            </div>
          ) : (
            mcpServers.map((srv) => {
              const summary =
                srv.transport === "stdio"
                  ? [srv.command ?? "", ...srv.args].join(" ").trim()
                  : (srv.url ?? "");
              return (
                <div
                  key={srv.id}
                  className={`settings-row${srv.enabled ? "" : " is-dimmed"}`}
                >
                  <div className="settings-row-label">
                    <div className="setting-title">
                      {srv.id}{" "}
                      <span className="cap-badge" style={{ marginLeft: 4 }}>
                        {srv.transport}
                      </span>
                    </div>
                    <div className="setting-desc">
                      <code title={summary}>{summary}</code>
                    </div>
                  </div>
                  <div className="provider-actions">
                    <Toggle
                      compact
                      label={formatMessage(t.settings.mcp.enableAriaLabel, {
                        id: srv.id,
                      })}
                      checked={srv.enabled}
                      onChange={(next) => void handleToggleMcpEnabled(srv.id, next)}
                    />
                    <button
                      type="button"
                      className="ctrl-btn icon-only"
                      style={{ width: 28, height: 28 }}
                      aria-label={formatMessage(t.settings.mcp.removeAriaLabel, {
                        id: srv.id,
                      })}
                      title={t.settings.mcp.removeTitle}
                      onClick={() => setMcpToDelete(srv)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })
          )}

          <div className="settings-row stacked">
            <div className="setting-title">{t.settings.mcp.addTitle}</div>
            <div className="form-grid-2">
              <input
                type="text"
                className="text-input mono"
                placeholder={t.settings.mcp.idPlaceholder}
                aria-label={t.settings.mcp.idAriaLabel}
                value={mcpId}
                onChange={(e) => setMcpId(e.target.value)}
              />
              <CustomSelect
                className="text-input"
                ariaLabel={t.settings.mcp.transportAriaLabel}
                value={mcpTransport}
                options={[
                  { value: "stdio", label: t.settings.mcp.transportStdio },
                  { value: "http", label: t.settings.mcp.transportHttp },
                ]}
                onChange={(next) => setMcpTransport(next as McpServerTransport)}
              />

              {mcpTransport === "stdio" ? (
                <>
                  <input
                    type="text"
                    className="text-input mono"
                    placeholder={t.settings.mcp.commandPlaceholder}
                    aria-label={t.settings.mcp.commandAriaLabel}
                    value={mcpCommand}
                    onChange={(e) => setMcpCommand(e.target.value)}
                  />
                  <input
                    type="text"
                    className="text-input mono"
                    placeholder={t.settings.mcp.argsPlaceholder}
                    aria-label={t.settings.mcp.argsAriaLabel}
                    value={mcpArgs}
                    onChange={(e) => setMcpArgs(e.target.value)}
                  />
                  <label
                    className="settings-field-label"
                    style={{ gridColumn: "1 / -1" }}
                  >
                    <span>{t.settings.mcp.envVarsLabel}</span>
                    <textarea
                      className="text-input mono"
                      rows={2}
                      placeholder={"API_KEY={env:MY_API_KEY}"}
                      aria-label={t.settings.mcp.envVarsAriaLabel}
                      value={mcpEnvText}
                      onChange={(e) => setMcpEnvText(e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <>
                  <input
                    type="text"
                    className="text-input mono"
                    style={{ gridColumn: "1 / -1" }}
                    placeholder="https://example.com/mcp or http://127.0.0.1:8000/mcp"
                    aria-label={t.settings.mcp.urlAriaLabel}
                    value={mcpUrl}
                    onChange={(e) => setMcpUrl(e.target.value)}
                  />
                  <label
                    className="settings-field-label"
                    style={{ gridColumn: "1 / -1" }}
                  >
                    <span>{t.settings.mcp.headersLabel}</span>
                    <textarea
                      className="text-input mono"
                      rows={2}
                      placeholder={"Authorization: Bearer {env:MY_MCP_TOKEN}"}
                      aria-label={t.settings.mcp.headersAriaLabel}
                      value={mcpHeadersText}
                      onChange={(e) => setMcpHeadersText(e.target.value)}
                    />
                  </label>
                </>
              )}
            </div>

            <div className="setting-desc">
              {t.settings.mcp.secretHintPrefix} <code>{"{env:VAR_NAME}"}</code>{" "}
              {t.settings.mcp.secretHintSuffix}
            </div>

            {mcpError && (
              <div className="inline-error" role="alert">
                <ShieldAlert size={13} aria-hidden="true" />
                <span>{mcpError}</span>
              </div>
            )}
            {mcpNotice && <div className="inline-ok">{mcpNotice}</div>}

            <div>
              <button
                type="button"
                className="btn-primary"
                disabled={savingMcp}
                onClick={() => void handleSaveMcp()}
              >
                <Plus size={14} aria-hidden="true" />
                <span>
                  {savingMcp ? t.settings.mcp.saving : t.settings.mcp.addButton}
                </span>
              </button>
            </div>
          </div>
        </SettingsGroup>
      </div>

      {mcpToDelete && (
        <Suspense fallback={null}>
          <McpDeleteModal
            id={mcpToDelete.id}
            transport={mcpToDelete.transport}
            enabled={mcpToDelete.enabled}
            detail={
              mcpToDelete.transport === "stdio"
                ? [mcpToDelete.command ?? "", ...(mcpToDelete.args ?? [])]
                    .filter(Boolean)
                    .join(" ")
                : (mcpToDelete.url ?? "")
            }
            busy={deletingMcpId === mcpToDelete.id}
            onCancel={() => {
              if (!deletingMcpId) setMcpToDelete(null);
            }}
            onConfirm={() => void handleConfirmDeleteMcp()}
          />
        </Suspense>
      )}
    </>
  );
}
