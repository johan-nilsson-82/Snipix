import { useEffect, useRef, useState } from "react";
import { api, type SavedCapture } from "../platform/api";
import { paint } from "../platform/images";

/** File name without its extension. */
export const captureTitle = (capture: SavedCapture) => capture.name.replace(/\.[^.]+$/, "");

/** One thumbnail at a time: each briefly needs the whole screenshot in memory. */
let queue: Promise<unknown> = Promise.resolve();

/** Loads once it comes near the screen, and gives up its turn when it leaves again. */
export function Thumbnail({ capture }: { capture: SavedCapture }) {
  const { kind, name, modified } = capture;
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  /** Version that is shown; a new modified time means new contents. */
  const shown = useRef<number | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.at(-1)?.isIntersecting ?? false),
      { rootMargin: "200px" },
    );
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || shown.current === modified) return;
    let live = true;
    queue = queue.then(async () => {
      if (!live) return;
      // A damaged or just deleted file keeps an empty frame with its name.
      const pixels = await api.thumbnail(name).catch(() => null);
      if (!live || !pixels || !ref.current) return;
      paint(ref.current, pixels);
      shown.current = modified;
    });
    return () => {
      live = false;
    };
  }, [visible, name, modified]);

  const picture = <canvas ref={ref} width={120} height={75} />;
  return kind === "video" ? <span className="video-thumbnail">{picture}</span> : picture;
}
