import { useState } from "react";
import { Pencil, Plus, ShieldAlert, Trash2, X } from "lucide-react";
import { Toggle } from "@/components/settings/SettingsPrimitives";
import { useI18n } from "@/lib/i18n";
import { formatIpcError } from "@/lib/ipc";
import type { PromptSnippet } from "@/types";

interface SnippetsSettingsProps {
  snippets: PromptSnippet[];
  onSaveSnippet: (snippet: PromptSnippet) => Promise<void>;
  onDeleteSnippet: (id: string) => Promise<void>;
}

export function SnippetsSettings({
  snippets,
  onSaveSnippet,
  onDeleteSnippet,
}: SnippetsSettingsProps) {
  const { t } = useI18n();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [trigger, setTrigger] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [showInStarter, setShowInStarter] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setTrigger("");
    setTitle("");
    setContent("");
    setShowInStarter(false);
    setError(null);
  };

  const startEdit = (snippet: PromptSnippet) => {
    setEditingId(snippet.id);
    setTrigger(snippet.trigger);
    setTitle(snippet.title);
    setContent(snippet.content);
    setShowInStarter(snippet.showInStarter);
    setError(null);
    setNotice(null);
  };

  const handleSave = async () => {
    setError(null);
    setNotice(null);
    const rawTrigger = trigger.trim().replace(/^\/+/, "").toLowerCase();
    if (!rawTrigger || !/^[a-z0-9_-]+$/.test(rawTrigger)) {
      setError(t.settings.snippets.invalidTriggerError);
      return;
    }
    if (!title.trim()) {
      setError(t.settings.snippets.titleRequiredError);
      return;
    }
    if (!content.trim()) {
      setError(t.settings.snippets.contentRequiredError);
      return;
    }

    const id = editingId ?? `snip-${rawTrigger}-${Date.now().toString(36)}`;
    setSaving(true);
    try {
      await onSaveSnippet({
        id,
        trigger: `/${rawTrigger}`,
        title: title.trim(),
        content: content.trim(),
        showInStarter,
      });
      setNotice(t.settings.snippets.savedNotice);
      resetForm();
    } catch (err) {
      setError(formatIpcError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-stack">
      <header className="settings-section-header">
        <h2 className="settings-section-title">{t.settings.sections.snippets}</h2>
        <p className="settings-intro">{t.settings.snippets.intro}</p>
      </header>

      <div className="settings-group">
        <div className="settings-group-title">{t.settings.snippets.listTitle}</div>
        <div className="settings-list">
          {snippets.length === 0 ? (
            <div className="settings-row">
              <div className="setting-desc">{t.settings.snippets.empty}</div>
            </div>
          ) : (
            snippets.map((snippet) => (
              <div key={snippet.id} className="settings-row">
                <div className="settings-row-label">
                  <div className="setting-title">
                    <code>{snippet.trigger}</code> · {snippet.title}
                    {snippet.showInStarter && (
                      <span className="cap-badge accent" style={{ marginLeft: 6 }}>
                        {t.settings.snippets.starterBadge}
                      </span>
                    )}
                  </div>
                  <div className="setting-desc">{snippet.content}</div>
                </div>
                <div className="provider-actions">
                  <button
                    type="button"
                    className="harness-order-btn"
                    aria-label={t.common.rename}
                    title={t.settings.snippets.editTitle}
                    onClick={() => startEdit(snippet)}
                  >
                    <Pencil size={12} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="harness-order-btn"
                    aria-label={t.common.delete}
                    title={t.common.delete}
                    onClick={() => {
                      void onDeleteSnippet(snippet.id).catch((err) =>
                        setError(formatIpcError(err)),
                      );
                      if (editingId === snippet.id) resetForm();
                    }}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-title">
          {editingId ? t.settings.snippets.editTitle : t.settings.snippets.addTitle}
        </div>
        <div className="settings-list">
          <div className="settings-row is-column">
            <div className="settings-grid-2">
              <input
                type="text"
                className="text-input mono"
                placeholder={t.settings.snippets.triggerPlaceholder}
                aria-label={t.settings.snippets.triggerPlaceholder}
                value={trigger}
                onChange={(e) => setTrigger(e.target.value)}
              />
              <input
                type="text"
                className="text-input"
                placeholder={t.settings.snippets.titlePlaceholder}
                aria-label={t.settings.snippets.titlePlaceholder}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <textarea
              rows={4}
              className="text-input"
              placeholder={t.settings.snippets.contentPlaceholder}
              aria-label={t.settings.snippets.contentPlaceholder}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            <div className="settings-row" style={{ padding: 0, border: 0 }}>
              <div className="settings-row-label">
                <div className="setting-title">{t.settings.snippets.showInStarterLabel}</div>
                <div className="setting-desc">{t.settings.snippets.showInStarterDesc}</div>
              </div>
              <Toggle
                label={t.settings.snippets.showInStarterLabel}
                checked={showInStarter}
                onChange={setShowInStarter}
              />
            </div>
            {error && (
              <div className="inline-error" role="alert">
                <ShieldAlert size={13} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
            {notice && <div className="inline-ok">{notice}</div>}
            <div className="harness-card-footer">
              <button
                type="button"
                className="btn-primary is-compact"
                disabled={saving}
                onClick={() => void handleSave()}
              >
                <Plus size={12} aria-hidden="true" />
                <span>
                  {editingId
                    ? t.settings.snippets.updateButton
                    : t.settings.snippets.addButton}
                </span>
              </button>
              {editingId && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={resetForm}
                >
                  <X size={12} aria-hidden="true" />
                  <span>{t.common.cancel}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
