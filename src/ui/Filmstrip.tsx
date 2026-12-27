import { useEffect, useRef, useState } from "react";
import { api, type SavedCapture } from "../platform/api";
import { paint } from "../platform/images";

/** Drag type carrying a capture's file name from the strip to the editor. */
export const CAPTURE_DRAG = "application/x-snipix-capture";

/** One thumbnail at a time: each briefly needs the whole screenshot in memory. */
let queue: Promise<unknown> = Promise.resolve();

/** Saved captures, newest first, along the bottom of the window. */
export function Filmstrip(props: {
  captures: SavedCapture[];
  activePath: string | null;
  unsavedPaths: Set<string | null>;
  onOpen: (capture: SavedCapture) => void;
}) {
  const { captures, activePath, unsavedPaths, onOpen } = props;
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!activePath) return;
    list.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activePath]);

  if (captures.length === 0) return null;
  return (
    <nav
      ref={list}
      className="filmstrip"
      aria-label="Saved screenshots"
      onWheel={(e) => {
        if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY;
      }}
    >
      {captures.map((capture) => (
        <button
          type="button"
          key={capture.path}
          title={`${capture.path}\nClick to open, or drag onto the picture to insert`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(CAPTURE_DRAG, capture.name);
            e.dataTransfer.effectAllowed = "copy";
          }}
          aria-current={capture.path === activePath}
          onClick={() => onOpen(capture)}
        >
          <Thumbnail name={capture.name} modified={capture.modified} />
          <span>
            {capture.name.replace(/\.png$/i, "")}
            {unsavedPaths.has(capture.path) && " •"}
          </span>
        </button>
      ))}
    </nav>
  );
}

function Thumbnail({ name, modified }: { name: string; modified: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && setVisible(true),
      { rootMargin: "200px" },
    );
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  // `modified` is a dependency because a new modified time means new contents.
  useEffect(() => {
    if (!visible) return;
    let live = true;
    queue = queue.then(async () => {
      if (!live) return;
      // A damaged or just deleted file keeps an empty frame with its name.
      const pixels = await api.thumbnail(name).catch(() => null);
      if (live && pixels && ref.current) paint(ref.current, pixels);
    });
    return () => {
      live = false;
    };
  }, [visible, name, modified]);

  return <canvas ref={ref} width={120} height={75} />;
}
