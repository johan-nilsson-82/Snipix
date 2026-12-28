import type { SavedCapture } from "../platform/api";
import { Icon } from "./Icon";
import { captureTitle } from "./Thumbnail";

/**
 * Marks on the page whether Shift is down, so that the style sheet can swap the icon on
 * every thumbnail at once. The mouse tells it too, as the key may go down in another window.
 */
export function watchShift(): () => void {
  const update = (e: KeyboardEvent | PointerEvent) =>
    document.documentElement.classList.toggle("shift", e.shiftKey);
  const release = () => document.documentElement.classList.remove("shift");
  const events = ["keydown", "keyup", "pointermove", "pointerdown"] as const;
  for (const name of events) window.addEventListener(name, update, true);
  window.addEventListener("blur", release);
  return () => {
    for (const name of events) window.removeEventListener(name, update, true);
    window.removeEventListener("blur", release);
  };
}

/** The red button on a thumbnail: a trash can, or a cross while Shift is down to delete for good. */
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
      <Icon name="delete" />
      <Icon name="close" />
    </button>
  );
}
