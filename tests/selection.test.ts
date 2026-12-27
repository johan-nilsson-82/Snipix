import { expect, test } from "bun:test";
import {
  moveEdges,
  moveRect,
  placeBeside,
  spanRect,
  stepTarget,
  targetAt,
  toPixel,
} from "../src/core/selection";

const frame = { width: 3840, height: 2160 };

test("CSS positions map to physical pixels at mixed scale factors", () => {
  for (const scale of [1, 1.25, 1.5, 1.75, 2]) {
    const viewport = { width: frame.width / scale, height: frame.height / scale };
    for (const pixel of [0, 1, 777, 3839]) {
      const middle = { x: (pixel + 0.5) / scale, y: 0 };
      expect(toPixel(middle, viewport, frame).x).toBe(pixel);
    }
    expect(toPixel({ x: viewport.width, y: -3 }, viewport, frame)).toEqual({ x: 3839, y: 0 });
  }
});

test("a span includes both end pixels in every direction", () => {
  const a = { x: 10, y: 20 };
  const b = { x: 14, y: 18 };
  expect(spanRect(a, b)).toEqual({ x: 10, y: 18, width: 5, height: 3 });
  expect(spanRect(b, a)).toEqual(spanRect(a, b));
  expect(spanRect(a, a)).toEqual({ x: 10, y: 20, width: 1, height: 1 });
});

test("nudging moves by one pixel and stops at the display edge", () => {
  const rect = { x: 3830, y: 0, width: 10, height: 10 };
  expect(moveRect(rect, 1, 1, frame)).toEqual({ ...rect, y: 1 });
  expect(moveRect(rect, -1, -1, frame)).toEqual({ ...rect, x: 3829 });
});

test("edges move independently and never invert", () => {
  const rect = { x: 10, y: 10, width: 3, height: 3 };
  expect(moveEdges(rect, "end", 1, 0, frame)).toEqual({ ...rect, width: 4 });
  expect(moveEdges(rect, "start", -1, 0, frame)).toEqual({ ...rect, x: 9, width: 4 });
  expect(moveEdges(rect, "end", -10, 0, frame)).toEqual({ ...rect, width: 1 });
  expect(moveEdges(rect, "start", 10, 0, frame)).toEqual({ ...rect, x: 12, width: 1 });
});

test("the magnifier stays on screen", () => {
  const panel = { width: 200, height: 240 };
  const viewport = { width: 1000, height: 800 };
  expect(placeBeside({ x: 100, y: 100 }, panel, viewport)).toEqual({ x: 124, y: 124 });
  expect(placeBeside({ x: 990, y: 790 }, panel, viewport)).toEqual({ x: 766, y: 526 });
});

test("stepping through nested window parts", () => {
  const parts = [100, 50, 10].map((width) => ({ x: 0, y: 0, width, height: 9 }));
  expect(targetAt(parts, 0)?.width).toBe(10);
  let up = stepTarget(parts, 0, 1);
  expect(targetAt(parts, up)?.width).toBe(50);
  up = stepTarget(parts, up, 1);
  expect(targetAt(parts, up)?.width).toBe(100);
  // The whole window stays chosen where there are more parts.
  expect(targetAt([{ x: 0, y: 0, width: 999, height: 9 }, ...parts], up)?.width).toBe(999);
  expect(targetAt(parts, stepTarget(parts, up, -1))?.width).toBe(50);
  expect(stepTarget(parts, 0, -1)).toBe(0);
  expect(targetAt([], up)).toBeNull();
});
