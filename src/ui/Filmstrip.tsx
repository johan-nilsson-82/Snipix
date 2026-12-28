import { useEffect, useRef } from "react";
import { stampOf } from "../core/names";
import type { SavedCapture } from "../platform/api";
import { DeleteButton } from "./DeleteButton";
import { Icon } from "./Icon";
import { FolderButton, RenameButton } from "./RenameDialog";
import { CaptureName, captureTitle, dayFormat, Thumbnail } from "./Thumbnail";

/** Drag type carrying a capture's file name from the strip to the editor. */
export const CAPTURE_DRAG = "application/x-snipix-capture";

const HINTS: Record<SavedCapture["kind"], string> = {
  image: "Click to open, or drag onto the picture to insert",
  video: "Click to play",
  text: "Click to open",
};

/** Older captures are only in the gallery, which keeps the strip light. */
const LIMIT = 100;

/** Saved captures, newest first, along the bottom of the window. */
export function Filmstrip(props: {
  captures: SavedCapture[];
  activePath: string | null;
  unsavedPaths: Set<string | null>;
  onOpen: (capture: SavedCapture) => void;
  onDelete: (capture: SavedCapture, forGood: boolean) => void;
  onRename: (capture: SavedCapture) => void;
  onShow: (capture: SavedCapture) => void;
  onGallery: () => void;
}) {
  const { captures, activePath, unsavedPaths, onOpen, onDelete, onRename, onShow, onGallery } =
    props;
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
          // biome-ignore lint/a11y/noStaticElementInteractions: the buttons inside do the same
          <div
            key={capture.path}
            className="tile"
            onContextMenu={(e) => {
              e.preventDefault();
              onRename(capture);
            }}
          >
            <button
              type="button"
              title={`${capture.path}\n${HINTS[capture.kind]}`}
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
                {unsavedPaths.has(capture.path) && "• "}
                <CaptureName capture={capture} />
              </span>
              {!stampOf(captureTitle(capture)) && <time>{dayFormat.format(capture.created)}</time>}
            </button>
            <FolderButton capture={capture} onShow={() => onShow(capture)} />
            <RenameButton capture={capture} onRename={() => onRename(capture)} />
            <DeleteButton capture={capture} onDelete={(forGood) => onDelete(capture, forGood)} />
          </div>
        ))}
      </nav>
    </div>
  );
}
