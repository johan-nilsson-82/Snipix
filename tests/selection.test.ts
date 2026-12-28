import { expect, test } from "bun:test";
import {
  firstBox,
  moveEdges,
  moveRect,
  moveShapedEdges,
  placeBeside,
  reshape,
  shapedSpan,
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

test("a slide shape is kept while drawing in every direction", () => {
  const ratio = 16 / 9;
  const from = { x: 1000, y: 1000 };
  expect(shapedSpan(from, { x: 1159, y: 1010 }, ratio, frame)).toEqual({
    ...from,
    width: 160,
    height: 90,
  });
  expect(shapedSpan(from, { x: 990, y: 911 }, ratio, frame)).toEqual({
    x: 841,
    y: 911,
    width: 160,
    height: 90,
  });
  // The display ends at the bottom, so the width stops growing too.
  const low = shapedSpan({ x: 0, y: 2070 }, { x: 3000, y: 2159 }, ratio, frame);
  expect(low).toEqual({ x: 0, y: 2070, width: 160, height: 90 });
  expect(shapedSpan(from, { x: 1004, y: 1001 }, null, frame).height).toBe(2);
});

test("edges of a slide shape follow each other", () => {
  const rect = { x: 100, y: 100, width: 1600, height: 900 };
  const ratio = 16 / 9;
  expect(moveShapedEdges(rect, "end", 16, 0, ratio, frame)).toEqual({
    ...rect,
    width: 1616,
    height: 909,
  });
  expect(moveShapedEdges(rect, "end", 0, -9, ratio, frame)).toEqual({
    ...rect,
    width: 1584,
    height: 891,
  });
  expect(moveShapedEdges(rect, "start", 16, 0, ratio, frame)).toEqual({
    x: 116,
    y: 109,
    width: 1584,
    height: 891,
  });
  expect(moveShapedEdges(rect, "end", 1, 0, null, frame)).toEqual({ ...rect, width: 1601 });
});

test("changing the shape keeps the middle and stays on the display", () => {
  const rect = { x: 100, y: 100, width: 1600, height: 900 };
  expect(reshape(rect, 4 / 3, frame)).toEqual({ x: 100, y: 0, width: 1600, height: 1200 });
  expect(reshape(rect, null, frame)).toEqual(rect);
  const all = reshape({ x: 0, y: 0, width: 3440, height: 1440 }, 16 / 9, {
    width: 3440,
    height: 1440,
  });
  expect(all).toEqual({ x: 440, y: 0, width: 2560, height: 1440 });
});

test("the first box is a slide in the middle", () => {
  expect(firstBox(16 / 9, frame)).toEqual({ x: 960, y: 540, width: 1920, height: 1080 });
  const small = firstBox(16 / 9, { width: 1920, height: 1080 });
  expect(small).toEqual({ x: 192, y: 108, width: 1536, height: 864 });
});
