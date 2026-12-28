import { useRef, useState } from "react";
import type { SavedCapture } from "../platform/api";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { captureTitle, Thumbnail } from "./Thumbnail";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** All saved captures, newest first. */
export function Gallery(props: {
  captures: SavedCapture[];
  activePath: string | null;
  onOpen: (capture: SavedCapture) => void;
  /** Resolves to a message about what happened. */
  onDelete: (captures: SavedCapture[]) => Promise<string>;
  onClose: () => void;
}) {
  const { captures, activePath, onOpen, onDelete, onClose } = props;
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  /** Where a range starts when Shift is held. */
  const last = useRef<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  // Files can disappear while the gallery is open.
  const chosen = captures.filter((c) => ticked.has(c.path));

  const tick = (capture: SavedCapture, on: boolean, range: boolean) => {
    const to = captures.indexOf(capture);
    const start = range ? captures.findIndex((c) => c.path === last.current) : -1;
    const from = start < 0 ? to : start;
    const next = new Set(ticked);
    for (const { path } of captures.slice(Math.min(from, to), Math.max(from, to) + 1)) {
      if (on) next.add(path);
      else next.delete(path);
    }
    last.current = capture.path;
    setTicked(next);
    setMessage("");
  };

  const remove = async (targets: SavedCapture[]) => {
    if (busy || targets.length === 0) return;
    setBusy(true);
    setMessage(await onDelete(targets));
    setBusy(false);
    // The button that had the focus is gone; the shortcuts should keep working.
    grid.current?.focus();
  };

  return (
    <Dialog title={`All pictures (${captures.length})`} className="gallery" onClose={onClose}>
      <div className="gallery-actions">
        <span role="status">{message || (chosen.length > 0 && `${chosen.length} selected`)}</span>
        {chosen.length > 0 && (
          <>
            <button type="button" onClick={() => setTicked(new Set())}>
              Clear
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => remove(chosen)}
            >
              Delete
            </button>
          </>
        )}
        <button type="button" aria-label="Close gallery" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: shortcuts for the controls inside */}
      <div
        ref={grid}
        tabIndex={-1}
        className="gallery-grid"
        onKeyDown={(e) => {
          // The delete key of a Mac is called Backspace.
          if (e.key === "Delete" || e.key === "Backspace") void remove(chosen);
          if (e.key.toLowerCase() === "a" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            setTicked(new Set(captures.map((c) => c.path)));
            setMessage("");
          }
        }}
      >
        {captures.map((capture) => (
          <div key={capture.path} className="tile">
            <button
              type="button"
              title={capture.path}
              aria-current={capture.path === activePath}
              onClick={() => onOpen(capture)}
            >
              <Thumbnail capture={capture} />
              <strong>{captureTitle(capture)}</strong>
              <span>{dateFormat.format(capture.modified)}</span>
            </button>
            <input
              type="checkbox"
              aria-label={`Select ${captureTitle(capture)}`}
              title="Select (hold Shift for a range)"
              checked={ticked.has(capture.path)}
              onChange={(e) =>
                tick(capture, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)
              }
            />
            <button
              type="button"
              className="tile-delete"
              aria-label={`Delete ${captureTitle(capture)}`}
              title="Delete"
              disabled={busy}
              onClick={() => remove([capture])}
            >
              <Icon name="close" />
            </button>
          </div>
        ))}
        {captures.length === 0 && <p>No pictures.</p>}
      </div>
    </Dialog>
  );
}
