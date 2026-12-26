import { ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { PermissionRuleEntry } from "@/types";

interface PermissionsSettingsProps {
  rules: PermissionRuleEntry[];
  onDeleteRule: (harnessId: string, toolKind: string) => Promise<void>;
  onClearRules: () => Promise<void>;
}

export function PermissionsSettings({
  rules,
  onDeleteRule,
  onClearRules,
}: PermissionsSettingsProps) {
  const { t } = useI18n();

  return (
    <div className="settings-stack">
      <header className="settings-section-header">
        <h2 className="settings-section-title">{t.settings.sections.permissions}</h2>
        <p className="settings-intro">{t.settings.permissions.intro}</p>
      </header>

      <div className="harness-callout">
        <div className="harness-callout-head">
          <ShieldAlert size={13} aria-hidden="true" />
          <strong>{t.settings.permissions.advisoryTitle}</strong>
        </div>
        <p className="setting-desc">{t.settings.permissions.advisoryDesc}</p>
      </div>

      <div className="settings-group">
        <div className="settings-group-head-row" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div className="settings-group-title">{t.settings.permissions.rulesGroupTitle}</div>
          {rules.length > 0 && (
            <button
              type="button"
              className="btn-secondary is-compact"
              onClick={() => void onClearRules()}
            >
              <Trash2 size={12} aria-hidden="true" />
              <span>{t.settings.permissions.clearAll}</span>
            </button>
          )}
        </div>
        <div className="settings-list">
          {rules.length === 0 ? (
            <div className="settings-row">
              <div className="setting-desc">{t.settings.permissions.empty}</div>
            </div>
          ) : (
            rules.map((rule) => {
              const isAllow = rule.decision === "allow_always";
              const isWriteRule = rule.toolKind.startsWith("external_write:");
              const displayTarget = isWriteRule
                ? rule.toolKind.slice("external_write:".length)
                : rule.toolKind;
              return (
                <div
                  key={`${rule.harnessId}:${rule.toolKind}`}
                  className="settings-row"
                >
                  <div className="settings-row-label">
                    <div className="setting-title" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <ShieldCheck size={13} aria-hidden="true" />
                      <code>{rule.harnessId}</code>
                      <span className="mono-muted">·</span>
                      <span>{isWriteRule ? t.settings.permissions.externalWriteLabel : displayTarget}</span>
                      <span className={`cap-badge${isAllow ? " accent" : ""}`}>
                        {isAllow
                          ? t.settings.permissions.allowAlwaysBadge
                          : t.settings.permissions.denyAlwaysBadge}
                      </span>
                    </div>
                    {isWriteRule && (
                      <div className="setting-desc">
                        <code>{displayTarget}</code>
                      </div>
                    )}
                  </div>
                  <div className="provider-actions">
                    <button
                      type="button"
                      className="btn-secondary is-compact"
                      onClick={() =>
                        void onDeleteRule(rule.harnessId, rule.toolKind)
                      }
                    >
                      <Trash2 size={12} aria-hidden="true" />
                      <span>{t.settings.permissions.revoke}</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
