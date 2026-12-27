import type { SavedCapture } from "../platform/api";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { Thumbnail } from "./Thumbnail";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** All saved captures, newest first. */
export function Gallery(props: {
  captures: SavedCapture[];
  activePath: string | null;
  onOpen: (capture: SavedCapture) => void;
  onClose: () => void;
}) {
  const { captures, activePath, onOpen, onClose } = props;
  return (
    <Dialog title={`All pictures (${captures.length})`} className="gallery" onClose={onClose}>
      <button type="button" className="gallery-close" aria-label="Close gallery" onClick={onClose}>
        <Icon name="close" />
      </button>
      <div className="gallery-grid">
        {captures.map((capture) => (
          <button
            type="button"
            key={capture.path}
            title={capture.path}
            aria-current={capture.path === activePath}
            onClick={() => onOpen(capture)}
          >
            <Thumbnail capture={capture} />
            <strong>{capture.name.replace(/\.png$/i, "")}</strong>
            <span>{dateFormat.format(capture.modified)}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}
