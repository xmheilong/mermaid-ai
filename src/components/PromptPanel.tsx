import { PROMPT_MODES, PROMPT_PRESETS, useAiPrompt, type PromptMode } from "../ai/prompt";
import { useT } from "../i18n";

/**
 * The system prompt a Generate turn asks with, shown as the editable text
 * itself, one per mode.
 *
 * The box starts on the built-in prompt of the mode being edited — the same
 * words that mode already sends — so opening the panel is not a blank page to
 * invent from. Edits stay in the box until "Save" is pressed, so a
 * half-typed prompt is never what the next turn sends; "Default" puts the
 * built-in prompt of that mode back (empty for Q&A), and a saved blank box
 * sends no system prompt rather than falling back to it.
 */
export function PromptPanel() {
  const prompts = useAiPrompt((s) => s.prompts);
  const mode = useAiPrompt((s) => s.mode);
  const setMode = useAiPrompt((s) => s.setMode);
  const setPrompt = useAiPrompt((s) => s.setPrompt);
  const resetPrompt = useAiPrompt((s) => s.resetPrompt);
  const t = useT();
  // The half-typed prompt lives in the store: the panel is mounted only
  // while shown, and component state would forget it on every switch away.
  const draft = useAiPrompt((s) => s.draft);
  const setDraft = useAiPrompt((s) => s.setDraft);
  const isDefault = prompts[mode] === PROMPT_PRESETS[mode];
  const dirty = draft !== prompts[mode];
  const save = () => {
    if (!dirty) return;
    setPrompt(mode, draft);
  };
  return (
    <div className="prompt-panel">
      <p className="prompt-hint">{t("prompt.hint")}</p>
      <div className="prompt-modes" role="group" aria-label={t("prompt.modes")}>
        {PROMPT_MODES.map((m: PromptMode) => (
          <button
            key={m}
            type="button"
            className={`editor-action prompt-mode${m === mode ? " active" : ""}`}
            aria-pressed={m === mode}
            title={t(`prompt.modeHint.${m}`)}
            onClick={() => setMode(m)}
          >
            {t(`prompt.mode.${m}`)}
          </button>
        ))}
      </div>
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
          disabled={isDefault && draft === PROMPT_PRESETS[mode]}
          onClick={() => {
            setDraft(PROMPT_PRESETS[mode]);
            resetPrompt(mode);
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
