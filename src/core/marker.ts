import type { Point } from "./types";

/** Slanted tip of a highlighter pen that is `size` high, around 0, 0. */
export function markerTip(size: number): Point[] {
  const [half, width, slant] = [size / 2, size * 0.12, size * 0.1];
  return [
    { x: slant - width, y: -half },
    { x: slant + width, y: -half },
    { x: width - slant, y: half },
    { x: -width - slant, y: half },
  ];
}

/**
 * The area the tip covers between each pair of points. All shapes turn the same
 * way, so filling them as one path colors overlapping parts only once.
 */
export function markerShapes(points: Point[], size: number): Point[][] {
  const tip = markerTip(size);
  const at = (p: Point) => tip.map((t) => ({ x: p.x + t.x, y: p.y + t.y }));
  return points.map((p, i) => convexHull([...at(points[i - 1] ?? p), ...at(p)]));
}

function convexHull(points: Point[]): Point[] {
  const sorted = points.toSorted((a, b) => a.x - b.x || a.y - b.y);
  const half = (input: Point[]) => {
    const chain: Point[] = [];
    for (const p of input) {
      for (;;) {
        const [a, b] = chain.slice(-2);
        if (!a || !b || (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break;
        chain.pop();
      }
      chain.push(p);
    }
    return chain.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}
