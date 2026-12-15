import { DEFAULT_SYSTEM_PROMPT, useAiPrompt } from "../ai/prompt";
import { useT } from "../i18n";

/**
 * The system prompt a Generate turn asks with, shown as the editable text
 * itself.
 *
 * The box starts on the built-in prompt — the same words the chat already
 * sent — so opening the tab is not a blank page to invent from. Edits stay in
 * the box until "Save" is pressed, so a half-typed prompt is never what the
 * next turn sends; "Default" puts the built-in prompt back, and a blank box
 * falls back to it rather than sending no instruction at all.
 */
export function PromptPanel() {
  const prompt = useAiPrompt((s) => s.prompt);
  const setPrompt = useAiPrompt((s) => s.setPrompt);
  const resetPrompt = useAiPrompt((s) => s.resetPrompt);
  const t = useT();
  // The half-typed prompt lives in the store: the tab is mounted only while
  // shown, and component state would forget it on every switch away and back.
  const draft = useAiPrompt((s) => s.draft);
  const setDraft = useAiPrompt((s) => s.setDraft);
  const isDefault = prompt === DEFAULT_SYSTEM_PROMPT;
  const dirty = draft !== prompt;
  const save = () => {
    if (!dirty) return;
    setPrompt(draft);
  };
  return (
    <div className="prompt-panel">
      <p className="prompt-hint">{t("prompt.hint")}</p>
      <label className="prompt-field">
        <span>{t("prompt.label")}</span>
        <textarea
          value={draft}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <div className="prompt-actions">
        <button
          type="button"
          className="editor-action"
          title={t("prompt.defaultHint")}
          disabled={isDefault && draft === DEFAULT_SYSTEM_PROMPT}
          onClick={() => {
            setDraft(DEFAULT_SYSTEM_PROMPT);
            resetPrompt();
          }}
        >
          {t("prompt.default")}
        </button>
        <button
          type="button"
          className="editor-action prompt-save"
          title={t("prompt.saveHint")}
          disabled={!dirty}
          onClick={save}
        >
          {t("prompt.save")}
        </button>
      </div>
    </div>
  );
}
