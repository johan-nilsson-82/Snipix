import { clamp } from "./geometry";
import type { Point, Rect } from "./types";

/** Region selection in whole physical pixels of one display's frame. */
export interface Size {
  width: number;
  height: number;
}

/** The frame pixel under a CSS position, for any scale factor. */
export function toPixel(client: Point, viewport: Size, frame: Size): Point {
  return {
    x: clamp(Math.floor((client.x * frame.width) / viewport.width), 0, frame.width - 1),
    y: clamp(Math.floor((client.y * frame.height) / viewport.height), 0, frame.height - 1),
  };
}

/** Both end pixels are included, so the pixels under the crosshair are kept. */
export function spanRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x) + 1,
    height: Math.abs(a.y - b.y) + 1,
  };
}

export const movePoint = (p: Point, dx: number, dy: number, frame: Size): Point => ({
  x: clamp(p.x + dx, 0, frame.width - 1),
  y: clamp(p.y + dy, 0, frame.height - 1),
});

export const moveRect = (r: Rect, dx: number, dy: number, frame: Size): Rect => ({
  ...r,
  x: clamp(r.x + dx, 0, frame.width - r.width),
  y: clamp(r.y + dy, 0, frame.height - r.height),
});

export const firstPixel = (r: Rect): Point => ({ x: r.x, y: r.y });
export const lastPixel = (r: Rect): Point => ({
  x: r.x + r.width - 1,
  y: r.y + r.height - 1,
});

/** Move the right/bottom ("end") or left/top ("start") edges. */
export function moveEdges(
  r: Rect,
  edge: "start" | "end",
  dx: number,
  dy: number,
  frame: Size,
): Rect {
  const first = firstPixel(r);
  const last = lastPixel(r);
  if (edge === "end") {
    const p = movePoint(last, dx, dy, frame);
    return spanRect(first, { x: Math.max(p.x, first.x), y: Math.max(p.y, first.y) });
  }
  const p = movePoint(first, dx, dy, frame);
  return spanRect({ x: Math.min(p.x, last.x), y: Math.min(p.y, last.y) }, last);
}

/** Shape of a selection as width / height; null leaves it free. */
export type Ratio = number | null;

/**
 * A rectangle of a fixed shape with one corner on `anchor`, growing to the left
 * or up if asked. It becomes smaller than `width` where the display ends.
 */
export function shapedRect(
  anchor: Point,
  left: boolean,
  up: boolean,
  width: number,
  ratio: number,
  frame: Size,
): Rect {
  const roomX = left ? anchor.x + 1 : frame.width - anchor.x;
  const roomY = up ? anchor.y + 1 : frame.height - anchor.y;
  const w = Math.max(1, Math.min(Math.round(width), roomX, Math.floor(roomY * ratio)));
  const h = clamp(Math.round(w / ratio), 1, roomY);
  return {
    x: left ? anchor.x - w + 1 : anchor.x,
    y: up ? anchor.y - h + 1 : anchor.y,
    width: w,
    height: h,
  };
}

/** Like `spanRect`, in the given shape. It reaches at least as far as `b` one way. */
export function shapedSpan(a: Point, b: Point, ratio: Ratio, frame: Size): Rect {
  const free = spanRect(a, b);
  if (ratio === null) return free;
  const width = Math.max(free.width, free.height * ratio);
  return shapedRect(a, b.x < a.x, b.y < a.y, width, ratio, frame);
}

/** Like `moveEdges`, in the given shape: the edge that is not asked for follows. */
export function moveShapedEdges(
  r: Rect,
  edge: "start" | "end",
  dx: number,
  dy: number,
  ratio: Ratio,
  frame: Size,
): Rect {
  if (ratio === null) return moveEdges(r, edge, dx, dy, frame);
  const start = edge === "start";
  const grow = start ? -1 : 1;
  const width = dx ? r.width + dx * grow : (r.height + dy * grow) * ratio;
  return shapedRect(start ? lastPixel(r) : firstPixel(r), start, start, width, ratio, frame);
}

/** Give a selection another shape around the same middle. */
export function reshape(r: Rect, ratio: Ratio, frame: Size): Rect {
  if (ratio === null) return r;
  const shaped = shapedRect({ x: 0, y: 0 }, false, false, r.width, ratio, frame);
  return moveRect(
    { ...shaped, x: r.x, y: r.y },
    (r.width - shaped.width) >> 1,
    (r.height - shaped.height) >> 1,
    frame,
  );
}

/** The first box: a full HD slide if the display has room for it, in the middle. */
export function firstBox(ratio: Ratio, frame: Size): Rect {
  const shape = ratio ?? 16 / 9;
  const width = Math.min(1920, frame.width * 0.8, frame.height * 0.8 * shape);
  const box = shapedRect({ x: 0, y: 0 }, false, false, width, shape, frame);
  return { ...box, x: (frame.width - box.width) >> 1, y: (frame.height - box.height) >> 1 };
}

/** Put a panel next to the pointer, flipping sides at the screen edges. */
export function placeBeside(pointer: Point, panel: Size, viewport: Size, gap = 24): Point {
  const place = (at: number, size: number, limit: number) => {
    const after = at + gap;
    const position = after + size <= limit ? after : at - gap - size;
    return clamp(position, 0, Math.max(0, limit - size));
  };
  return {
    x: place(pointer.x, panel.width, viewport.width),
    y: place(pointer.y, panel.height, viewport.height),
  };
}

/**
 * Which of the nested targets is chosen, from large to small, when going `up`
 * steps from the smallest. WHOLE_WINDOW always gives the largest.
 */
export const WHOLE_WINDOW = Number.POSITIVE_INFINITY;
export const targetAt = (targets: Rect[], up: number): Rect | null =>
  targets[Math.max(0, targets.length - 1 - up)] ?? null;

/** Go one step larger (1) or smaller (-1). The largest one stays chosen elsewhere too. */
export function stepTarget(targets: Rect[], up: number, direction: 1 | -1): number {
  const largest = Math.max(0, targets.length - 1);
  const next = Math.min(up, largest) + direction;
  return next >= largest && direction === 1 ? WHOLE_WINDOW : Math.max(0, next);
}
