import type { Annotation, Point, Rect } from "./types";

export type Corner = "nw" | "ne" | "sw" | "se";
export const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

export const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

export function rectFrom(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

export function cornerPoint(box: Rect, corner: Corner): Point {
  return {
    x: corner.endsWith("w") ? box.x : box.x + box.width,
    y: corner.startsWith("n") ? box.y : box.y + box.height,
  };
}

const OPPOSITE: Record<Corner, Corner> = { nw: "se", ne: "sw", sw: "ne", se: "nw" };
export const oppositeCorner = (box: Rect, corner: Corner) => cornerPoint(box, OPPOSITE[corner]);

/** Drag one corner of `box` to `to`; the opposite corner stays where it is. */
export function resizeBox(box: Rect, corner: Corner, to: Point, keepAspect: boolean): Rect {
  const anchor = oppositeCorner(box, corner);
  let width = Math.max(1, Math.abs(to.x - anchor.x));
  let height = Math.max(1, Math.abs(to.y - anchor.y));
  if (keepAspect) {
    const scale = Math.max(width / box.width, height / box.height);
    width = box.width * scale;
    height = box.height * scale;
  }
  // Which side of the anchor the pointer is on; ties keep the original side.
  const left = to.x === anchor.x ? corner.endsWith("w") : to.x < anchor.x;
  const up = to.y === anchor.y ? corner.startsWith("n") : to.y < anchor.y;
  return {
    x: left ? anchor.x - width : anchor.x,
    y: up ? anchor.y - height : anchor.y,
    width,
    height,
  };
}

/** Snap the direction from `from` to `to` to 45° steps, keeping its length. */
export function snapAngle(from: Point, to: Point): Point {
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / step) * step;
  const length = distance(from, to);
  return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
}

export function translate<T extends Annotation>(object: T, dx: number, dy: number): T {
  const move = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
  switch (object.type) {
    case "arrow":
    case "line":
      return { ...object, a: move(object.a), b: move(object.b) };
    case "pen":
    case "marker":
      return { ...object, points: object.points.map(move) };
    case "text":
      return { ...object, at: move(object.at), tail: object.tail && move(object.tail) };
    case "step":
      return { ...object, at: move(object.at) };
    default:
      return { ...object, box: { ...object.box, ...move(object.box) } };
  }
}

/** Smallest whole-pixel rectangle around both; ignores rounding errors. */
export function unionRect(a: Rect, b: Rect): Rect {
  const slack = 0.01;
  const x = Math.floor(Math.min(a.x, b.x) + slack);
  const y = Math.floor(Math.min(a.y, b.y) + slack);
  return {
    x,
    y,
    width: Math.ceil(Math.max(a.x + a.width, b.x + b.width) - slack) - x,
    height: Math.ceil(Math.max(a.y + a.height, b.y + b.height) - slack) - y,
  };
}

export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Whole-pixel crop inside `bounds`, or null when nothing is left. */
export function cropRect(area: Rect, bounds: Rect): Rect | null {
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const x = clamp(Math.round(area.x), bounds.x, right);
  const y = clamp(Math.round(area.y), bounds.y, bottom);
  const width = clamp(Math.round(area.x + area.width), bounds.x, right) - x;
  const height = clamp(Math.round(area.y + area.height), bounds.y, bottom) - y;
  return width < 1 || height < 1 ? null : { x, y, width, height };
}

/** Drag a corner of a round or square marker; the opposite corner stays put. */
export function resizeMarker(box: Rect, corner: Corner, to: Point): { at: Point; size: number } {
  const next = resizeBox(box, corner, to, true);
  const anchor = oppositeCorner(box, corner);
  const size = clamp(Math.round(next.width / 2), 4, 1000);
  return {
    at: {
      x: anchor.x + (next.x < anchor.x ? -size : size),
      y: anchor.y + (next.y < anchor.y ? -size : size),
    },
    size,
  };
}
