import type { SavedCapture } from "../platform/api";
import { Icon } from "./Icon";
import { captureTitle } from "./Thumbnail";

/** The red cross on a thumbnail. With Shift the file is deleted for good. */
export function DeleteButton(props: {
  capture: SavedCapture;
  disabled?: boolean;
  onDelete: (forGood: boolean) => void;
}) {
  const { capture, disabled, onDelete } = props;
  return (
    <button
      type="button"
      className="tile-delete"
      aria-label={`Delete ${captureTitle(capture)}`}
      title="Delete (hold Shift to delete for good, without the Recycle Bin or Trash)"
      disabled={disabled}
      onClick={(e) => {
        // The next picture moves under the mouse, so a double click must not delete that too.
        if (e.detail <= 1) onDelete(e.shiftKey);
      }}
    >
      <Icon name="close" />
    </button>
  );
}
