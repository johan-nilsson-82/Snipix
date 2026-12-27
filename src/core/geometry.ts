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
      return { ...object, points: object.points.map(move) };
    case "text":
    case "step":
      return { ...object, at: move(object.at) };
    default:
      return { ...object, box: { ...object.box, ...move(object.box) } };
  }
}

/** Whole-pixel crop inside the base image, or null when nothing is left. */
export function cropRect(area: Rect, width: number, height: number): Rect | null {
  const x = clamp(Math.round(area.x), 0, width);
  const y = clamp(Math.round(area.y), 0, height);
  const right = clamp(Math.round(area.x + area.width), 0, width);
  const bottom = clamp(Math.round(area.y + area.height), 0, height);
  if (right - x < 1 || bottom - y < 1) return null;
  return { x, y, width: right - x, height: bottom - y };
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
