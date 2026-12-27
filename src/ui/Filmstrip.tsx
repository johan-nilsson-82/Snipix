import { useEffect, useRef } from "react";
import type { SavedCapture } from "../platform/api";
import { Icon } from "./Icon";
import { captureTitle, Thumbnail } from "./Thumbnail";

/** Drag type carrying a capture's file name from the strip to the editor. */
export const CAPTURE_DRAG = "application/x-snipix-capture";

/** Older captures are only in the gallery, which keeps the strip light. */
const LIMIT = 100;

/** Saved captures, newest first, along the bottom of the window. */
export function Filmstrip(props: {
  captures: SavedCapture[];
  activePath: string | null;
  unsavedPaths: Set<string | null>;
  onOpen: (capture: SavedCapture) => void;
  onGallery: () => void;
}) {
  const { captures, activePath, unsavedPaths, onOpen, onGallery } = props;
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!activePath) return;
    list.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activePath]);

  if (captures.length === 0) return null;
  return (
    <div className="captures">
      <button
        type="button"
        className="open-gallery"
        title="Show all pictures (G)"
        onClick={onGallery}
      >
        <Icon name="gallery" />
        All ({captures.length})
      </button>
      <nav
        ref={list}
        className="filmstrip"
        aria-label="Saved screenshots"
        onWheel={(e) => {
          if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {captures.slice(0, LIMIT).map((capture) => (
          <button
            type="button"
            key={capture.path}
            title={
              capture.kind === "video"
                ? `${capture.path}\nClick to play`
                : `${capture.path}\nClick to open, or drag onto the picture to insert`
            }
            draggable={capture.kind === "image"}
            onDragStart={(e) => {
              e.dataTransfer.setData(CAPTURE_DRAG, capture.name);
              e.dataTransfer.effectAllowed = "copy";
            }}
            aria-current={capture.path === activePath}
            onClick={() => onOpen(capture)}
          >
            <Thumbnail capture={capture} />
            <span>
              {captureTitle(capture)}
              {unsavedPaths.has(capture.path) && " •"}
            </span>
          </button>
        ))}
      </nav>
    </div>
  );
}
