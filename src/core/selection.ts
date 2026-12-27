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
