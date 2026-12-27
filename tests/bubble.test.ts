import { expect, test } from "bun:test";
import { bubbleBody, bubbleOutline } from "../src/core/bubble";
import { translate } from "../src/core/geometry";
import type { Point, TextObject } from "../src/core/types";

function inside(p: Point, outline: Point[]): boolean {
  let odd = false;
  outline.forEach((a, i) => {
    const b = outline.at(i - 1) as Point;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      odd = !odd;
  });
  return odd;
}

test("the whole text fits inside every bubble, wherever the tail points", () => {
  for (const shape of ["cartoon", "square"] as const) {
    for (const [width, height] of [
      [10, 40],
      [600, 40],
      [400, 400],
      [60, 500],
    ] as const) {
      const text = { x: 1000, y: 1000, width, height };
      const body = bubbleBody(text, 32, shape);
      for (let angle = 0; angle < 360; angle += 15) {
        const tail = {
          x: 1000 + 900 * Math.cos((angle * Math.PI) / 180),
          y: 1000 + 900 * Math.sin((angle * Math.PI) / 180),
        };
        const outline = bubbleOutline(body, 32, shape, tail);
        expect(outline).toContainEqual(tail);
        for (const x of [1000, 1000 + width]) {
          for (const y of [1000, 1000 + height]) expect(inside({ x, y }, outline)).toBe(true);
        }
      }
    }
  }
});

test("a tail inside the bubble is not drawn", () => {
  const body = { x: 0, y: 0, width: 200, height: 100 };
  for (const shape of ["cartoon", "square"] as const) {
    const tail = { x: 120, y: 60 };
    expect(bubbleOutline(body, 32, shape, tail)).not.toContainEqual(tail);
  }
});

test("a bubble moves together with its tail", () => {
  const text = { type: "text", at: { x: 1, y: 2 }, tail: { x: 5, y: 9 } } as TextObject;
  expect(translate(text, 10, 20)).toMatchObject({ at: { x: 11, y: 22 }, tail: { x: 15, y: 29 } });
  expect(translate({ ...text, tail: null }, 10, 20).tail).toBeNull();
});
