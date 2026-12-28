import { useEffect, useState } from "react";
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
  const [folder, setFolder] = useState("");
  useEffect(() => {
    api.saveFolder().then(setFolder, (e) => setError(errorMessage(e)));
  }, []);
  const set = (change: Partial<Settings>) => setDraft((d) => ({ ...d, ...change }));

  const chooseFolder = async () => {
    try {
      const saveDir = await api.chooseFolder();
      if (saveDir) {
        set({ saveDir });
        setFolder(saveDir);
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const save = async () => {
    try {
      props.onSaved(await api.saveSettings(draft));
      props.onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Dialog title="Settings" className="settings" onClose={props.onClose}>
      <fieldset>
        <legend>Shortcuts</legend>
        <ShortcutField
          label="Capture shortcut"
          value={draft.shortcut}
          capabilities={capabilities}
          onChange={(shortcut) => set({ shortcut })}
        />
        <ShortcutField
          label="Same area shortcut"
          value={draft.sameShortcut}
          capabilities={capabilities}
          onChange={(sameShortcut) => set({ sameShortcut })}
        />
        {capabilities.video && (
          <ShortcutField
            label="Video shortcut"
            value={draft.videoShortcut}
            capabilities={capabilities}
            onChange={(videoShortcut) => set({ videoShortcut })}
          />
        )}
        <ShortcutField
          label="Game shortcut"
          value={draft.gameShortcut}
          capabilities={capabilities}
          onChange={(gameShortcut) => set({ gameShortcut })}
        />
        <p className="hint">
          The game shortcut copies and saves the whole screen at once and stays in the game. A sound
          tells you that it is saved.
        </p>
        <p className="hint">
          {capabilities.globalShortcut
            ? "Click a field and press the keys. Backspace turns the shortcut off."
            : "Global shortcuts are not available in this desktop session."}
        </p>
      </fieldset>
      <fieldset>
        <legend>Starting and showing</legend>
        <label className="row">
          <span>Start in the background when I sign in</span>
          <input
            type="checkbox"
            checked={draft.autostart}
            onChange={(e) => set({ autostart: e.target.checked })}
          />
        </label>
        <label className="row">
          <span>
            {capabilities.os === "macos"
              ? "Show only in the menu bar, never in the Dock"
              : "Show only in the tray, never in the taskbar"}
          </span>
          <input
            type="checkbox"
            checked={draft.trayOnly}
            onChange={(e) => set({ trayOnly: e.target.checked })}
          />
        </label>
        {draft.trayOnly && (
          <p className="hint">
            If the window is behind others, click the Snipix icon in the{" "}
            {capabilities.os === "macos" ? "menu bar" : "tray"} to bring it back.
          </p>
        )}
      </fieldset>
      <fieldset>
        <legend>Taking pictures</legend>
        <div className="row">
          <span>Save screenshots in</span>
          <button type="button" onClick={chooseFolder}>
            Choose folder…
          </button>
        </div>
        <p className="hint path">{folder}</p>
        <label className="row">
          <span>Adjust the selection before saving</span>
          <input
            type="checkbox"
            checked={draft.adjustSelection}
            onChange={(e) => set({ adjustSelection: e.target.checked })}
          />
        </label>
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
      </fieldset>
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

function ShortcutField(props: {
  label: string;
  value: string;
  capabilities: Capabilities;
  onChange: (shortcut: string) => void;
}) {
  const { capabilities, value, onChange } = props;
  return (
    <label className="row">
      <span>{props.label}</span>
      <input
        readOnly
        disabled={!capabilities.globalShortcut}
        value={value ? displayShortcut(value, capabilities.os) : "Off"}
        onKeyDown={(e) => {
          if (e.key === "Tab" || e.key === "Escape") return;
          e.preventDefault();
          if (e.key === "Backspace" || e.key === "Delete") return onChange("");
          const shortcut = acceleratorFrom(e.nativeEvent);
          if (shortcut) onChange(shortcut);
        }}
        onKeyUp={(e) => {
          // Windows reports Print Screen only when the key is released.
          if (e.key !== "PrintScreen") return;
          const shortcut = acceleratorFrom(e.nativeEvent);
          if (shortcut) onChange(shortcut);
        }}
      />
    </label>
  );
}
