import { Modal } from "./Modal";
import { PromptPanel } from "./PromptPanel";
import { useT } from "../i18n";

/**
 * The application's settings, reached from the toolbar's overflow menu.
 *
 * The system prompt lives here now that the side panel is the chat and the
 * code is a dock under the canvas: it is a global preference changed once,
 * not a view to switch to while drawing.
 */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Modal title={t("settings.title")} className="settings-modal" onClose={onClose}>
      <div className="settings-body">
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
