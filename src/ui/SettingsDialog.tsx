import { useState } from "react";
import { api, type Capabilities, errorMessage, type Settings } from "../platform/api";
import { Dialog } from "./Dialog";
import { acceleratorFrom, displayShortcut } from "./shortcut";

export function SettingsDialog(props: {
  settings: Settings;
  capabilities: Capabilities;
  onSaved: (settings: Settings) => void;
  onClose: () => void;
}) {
  const { capabilities } = props;
  const [draft, setDraft] = useState(props.settings);
  const [error, setError] = useState("");
  const set = (change: Partial<Settings>) => setDraft((d) => ({ ...d, ...change }));

  const save = async () => {
    try {
      props.onSaved(await api.saveSettings(draft));
      props.onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Dialog title="Settings" onClose={props.onClose}>
      <label className="row">
        <span>Capture shortcut</span>
        <input
          readOnly
          disabled={!capabilities.globalShortcut}
          value={draft.shortcut ? displayShortcut(draft.shortcut, capabilities.os) : "Off"}
          onKeyDown={(e) => {
            if (e.key === "Tab" || e.key === "Escape") return;
            e.preventDefault();
            if (e.key === "Backspace" || e.key === "Delete") return set({ shortcut: "" });
            const shortcut = acceleratorFrom(e.nativeEvent);
            if (shortcut) set({ shortcut });
          }}
        />
      </label>
      <p className="hint">
        {capabilities.globalShortcut
          ? "Click the field and press the keys. Backspace turns the shortcut off."
          : "Global shortcuts are not available in this desktop session."}
      </p>
      <label className="row">
        <span>Delay when started from the window</span>
        <select
          value={draft.delaySeconds}
          onChange={(e) => set({ delaySeconds: Number(e.target.value) })}
        >
          <option value={0}>None</option>
          <option value={3}>3 seconds</option>
          <option value={5}>5 seconds</option>
          <option value={10}>10 seconds</option>
        </select>
      </label>
      <label className="row">
        <span>Include the mouse pointer</span>
        <input
          type="checkbox"
          disabled={!capabilities.cursor}
          checked={draft.includeCursor && capabilities.cursor}
          onChange={(e) => set({ includeCursor: e.target.checked })}
        />
      </label>
      {capabilities.note && <p className="hint">{capabilities.note}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="buttons">
        <button type="button" onClick={props.onClose}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={save}>
          Save settings
        </button>
      </div>
    </Dialog>
  );
}
