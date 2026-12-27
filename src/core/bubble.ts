import { clamp } from "./geometry";
import type { BubbleShape, Point, Rect } from "./types";

type Shape = Exclude<BubbleShape, "none">;

/** The bubble without its tail, big enough for the text box inside it. */
export function bubbleBody(text: Rect, size: number, shape: Shape): Rect {
  const [x, y] =
    shape === "square"
      ? [size * 0.45, size * 0.3]
      : [text.width * 0.2 + size * 0.5, text.height * 0.21 + size * 0.35];
  return {
    x: text.x - x,
    y: text.y - y,
    width: text.width + 2 * x,
    height: text.height + 2 * y,
  };
}

/** Closed outline including the tail. A tail that ends inside the bubble is left out. */
export const bubbleOutline = (body: Rect, size: number, shape: Shape, tail: Point): Point[] =>
  shape === "square" ? squareOutline(body, size, tail) : cartoonOutline(body, size, tail);

function cartoonOutline(body: Rect, size: number, tail: Point): Point[] {
  const [rx, ry] = [body.width / 2, body.height / 2];
  const center = { x: body.x + rx, y: body.y + ry };
  const [dx, dy] = [(tail.x - center.x) / rx, (tail.y - center.y) / ry];
  const angle = Math.atan2(dy, dx);
  const hasTail = Math.hypot(dx, dy) > 1.02;
  const speed = Math.hypot(rx * Math.sin(angle), ry * Math.cos(angle));
  // Half the opening for the tail, as an angle.
  const gap = hasTail ? Math.min(0.45, (size * 0.45) / speed) : 0;

  const steps = 180;
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const at = angle + gap + ((2 * Math.PI - 2 * gap) * i) / steps;
    return { x: center.x + rx * Math.cos(at), y: center.y + ry * Math.sin(at) };
  });
  const [first, last] = [points[0], points.at(-1)];
  if (!hasTail || !first || !last) return points;
  return [...points, ...curve(last, tail), ...curve(first, tail).reverse()];
}

/** Points on a slightly bent line; both sides of a tail bend the same way. */
function curve(from: Point, to: Point): Point[] {
  const bend = to.x < from.x ? 0.18 : -0.18;
  const control = {
    x: (from.x + to.x) / 2 + (to.y - from.y) * bend,
    y: (from.y + to.y) / 2 - (to.x - from.x) * bend,
  };
  return Array.from({ length: 16 }, (_, i) => {
    const t = (i + 1) / 16;
    const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2];
    return {
      x: a * from.x + b * control.x + c * to.x,
      y: a * from.y + b * control.y + c * to.y,
    };
  });
}

function squareOutline(body: Rect, size: number, tail: Point): Point[] {
  const { x, y, width, height } = body;
  const [right, bottom] = [x + width, y + height];
  const radius = Math.min(size * 0.2, width / 2, height / 2);
  // How far the tip is beyond the nearest edge; the tail starts on that side.
  const [dx, dy] = [tail.x - x - width / 2, tail.y - y - height / 2];
  const [outX, outY] = [Math.abs(dx) - width / 2, Math.abs(dy) - height / 2];
  const hasTail = Math.max(outX, outY) > 1;
  const vertical = outY >= outX;
  const side = !hasTail ? "" : vertical ? (dy < 0 ? "top" : "bottom") : dx < 0 ? "left" : "right";

  const half = Math.min(size * 0.45, (vertical ? width : height) / 2 - radius);
  const baseX = clamp(tail.x, x + radius + half, right - radius - half);
  const baseY = clamp(tail.y, y + radius + half, bottom - radius - half);
  const corner = (cx: number, cy: number, start: number) =>
    Array.from({ length: 9 }, (_, i) => {
      const at = ((start + i / 8) * Math.PI) / 2;
      return { x: cx + radius * Math.cos(at), y: cy + radius * Math.sin(at) };
    });
  const tailOn = (name: string, from: Point, to: Point) => (side === name ? [from, tail, to] : []);
  // Clockwise from the top left.
  return [
    ...corner(x + radius, y + radius, 2),
    ...tailOn("top", { x: baseX - half, y }, { x: baseX + half, y }),
    ...corner(right - radius, y + radius, 3),
    ...tailOn("right", { x: right, y: baseY - half }, { x: right, y: baseY + half }),
    ...corner(right - radius, bottom - radius, 0),
    ...tailOn("bottom", { x: baseX + half, y: bottom }, { x: baseX - half, y: bottom }),
    ...corner(x + radius, bottom - radius, 1),
    ...tailOn("left", { x, y: baseY + half }, { x, y: baseY - half }),
  ];
}
