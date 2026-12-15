import { Modal } from "./Modal";
import { PromptPanel } from "./PromptPanel";
import { useT } from "../i18n";
import { usePrefs } from "../prefs";

/**
 * The application's settings, reached from the toolbar's overflow menu.
 *
 * The system prompt lives here now that the side panel is the chat and the
 * code is a dock under the canvas: it is a global preference changed once,
 * not a view to switch to while drawing.
 */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const showInspector = usePrefs((s) => s.showInspector);
  const setShowInspector = usePrefs((s) => s.setShowInspector);
  return (
    <Modal title={t("settings.title")} className="settings-modal" onClose={onClose}>
      <div className="settings-body">
        <label className="settings-option" htmlFor="settings-show-inspector">
          <input
            id="settings-show-inspector"
            type="checkbox"
            checked={showInspector}
            onChange={(e) => setShowInspector(e.target.checked)}
          />
          <span className="settings-option-title">{t("settings.showInspector")}</span>
          <span className="settings-option-hint">{t("settings.showInspectorHint")}</span>
        </label>
        <PromptPanel />
      </div>
      <div className="modal-actions">
        <button type="button" onClick={onClose}>
          {t("common.close")}
        </button>
      </div>
    </Modal>
  );
}
