import { useEffect, useRef, useState } from "react";
import { fromText, type Grid, isTable } from "../core/layout";
import { fileTitle, stampOf } from "../core/names";
import { api, type SavedCapture } from "../platform/api";
import { paint } from "../platform/images";

/** Its name without extension. */
export const captureTitle = (capture: SavedCapture) => fileTitle(capture.name);

/** The name in a narrow place: the date stays together on one line. */
export function CaptureName({ capture }: { capture: SavedCapture }) {
  const title = captureTitle(capture);
  const stamp = stampOf(title);
  if (!stamp) return title;
  return (
    <>
      {title.slice(0, -stamp.length)}
      <span className="stamp">{stamp}</span>
    </>
  );
}

/** When it was taken, where the year is clear or does not matter. */
export const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "numeric",
});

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
      if (kind === "text") {
        const text = await api.openText(name).catch(() => null);
        if (!live || text === null || !ref.current) return;
        drawSheet(ref.current, fromText(text));
        shown.current = modified;
        return;
      }
      const pixels = await api.thumbnail(name).catch(() => null);
      if (!live || !pixels || !ref.current) return;
      paint(ref.current, pixels);
      shown.current = modified;
    });
    return () => {
      live = false;
    };
  }, [visible, kind, name, modified]);

  const picture = <canvas ref={ref} width={120} height={75} />;
  return kind === "video" ? <span className="video-thumbnail">{picture}</span> : picture;
}

/** The start of a text on a white page, with lines between the cells of a table. */
function drawSheet(canvas: HTMLCanvasElement, grid: Grid) {
  const [width, height, line] = [320, 200, 20];
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.font = '13px "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = "middle";
  const rows = grid.slice(0, height / line);
  const table = isTable(grid);
  ctx.strokeStyle = "#c9d1d3";
  let x = 0;
  for (let column = 0; x < width && column < (grid[0]?.length ?? 0); column++) {
    const texts = rows.map((row) => row[column] ?? "");
    const widest = Math.max(...texts.map((t) => ctx.measureText(t).width));
    const cell = table ? Math.min(160, Math.max(24, widest) + 12) : 24;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, 0, table ? cell : width, height);
    ctx.clip();
    ctx.fillStyle = "#1a1a1a";
    texts.forEach((t, row) => {
      ctx.fillText(t, x + 6, (row + 0.5) * line);
    });
    ctx.restore();
    x += cell;
    if (table) ctx.strokeRect(x + 0.5, -1, 0, rows.length * line + 1);
  }
  for (let row = 1; table && row <= rows.length; row++) {
    ctx.strokeRect(-1, row * line + 0.5, x + 1, 0);
  }
}
