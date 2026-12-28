import { useState } from "react";
import { errorMessage, type SavedCapture } from "../platform/api";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { captureTitle } from "./Thumbnail";

export function RenameDialog(props: {
  capture: SavedCapture;
  onRename: (title: string) => Promise<void>;
  onClose: () => void;
}) {
  const { capture, onRename, onClose } = props;
  const [title, setTitle] = useState(captureTitle(capture));
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={`Rename ${captureTitle(capture)}`} className="rename-dialog" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await onRename(title);
            onClose();
          } catch (error) {
            setProblem(errorMessage(error));
            setBusy(false);
          }
        }}
      >
        <input
          aria-label="New name"
          value={title}
          spellCheck={false}
          ref={(input) => {
            // Once, when the dialog has opened.
            if (input && document.activeElement !== input && !input.dataset.ready) {
              input.dataset.ready = "true";
              requestAnimationFrame(() => input.select());
            }
          }}
          onChange={(e) => {
            setTitle(e.target.value);
            setProblem("");
          }}
        />
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        <div className="buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || !title.trim()}>
            Rename
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** The pencil on a thumbnail. */
export function RenameButton(props: { capture: SavedCapture; onRename: () => void }) {
  return (
    <button
      type="button"
      className="tile-rename"
      aria-label={`Rename ${captureTitle(props.capture)}`}
      title="Rename (F2, or right-click the picture)"
      onClick={props.onRename}
    >
      <Icon name="rename" />
    </button>
  );
}

/** The folder on a thumbnail. */
export function FolderButton(props: { capture: SavedCapture; onShow: () => void }) {
  return (
    <button
      type="button"
      className="tile-folder"
      aria-label={`Show ${captureTitle(props.capture)} in its folder`}
      title="Show in folder"
      onClick={props.onShow}
    >
      <Icon name="folder" />
    </button>
  );
}
