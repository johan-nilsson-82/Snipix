import { expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { addObject, addStep, createDoc, reorder, viewRect } from "../src/core/doc";
import { type Context, type ImageSource, renderDoc } from "../src/core/render";
import { type Annotation, ARROW_HEADS, type ArrowHead, type Doc } from "../src/core/types";

/** Every pixel has a unique color, so any offset or resampling is visible. */
function pattern(width: number, height: number, blue: number) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const data = ctx.createImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    data.data.set([i % width, Math.floor(i / width), blue, 255], i * 4);
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

function solid(width: number, height: number, color: string) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  return canvas;
}

const images = new Map(
  Object.entries({
    base: pattern(200, 100, 40),
    inset: pattern(60, 30, 200),
    red: solid(50, 50, "#ff0000"),
    blue: solid(400, 400, "#0000ff"),
  }),
) as unknown as Map<string, ImageSource>;

function render(doc: Doc) {
  const { width, height } = viewRect(doc);
  const ctx = createCanvas(width, height).getContext("2d");
  renderDoc(ctx as unknown as Context, doc, images);
  return (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
}

const base = createDoc("base", 200, 100);
const image = (id: string, imageId: string, x: number, y: number, w: number, h: number) =>
  ({ id, type: "image", imageId, box: { x, y, width: w, height: h } }) satisfies Annotation;

test("base image is exported pixel for pixel", () => {
  const at = render(base);
  expect(at(0, 0)).toEqual([0, 0, 40, 255]);
  expect(at(199, 99)).toEqual([199, 99, 40, 255]);
});

test("cropping shifts the output without resampling", () => {
  const at = render({ ...base, crop: { x: 13, y: 7, width: 50, height: 40 } });
  expect(at(0, 0)).toEqual([13, 7, 40, 255]);
  expect(at(49, 39)).toEqual([62, 46, 40, 255]);
});

test("an inserted image at its own size keeps its exact pixels", () => {
  const at = render(addObject(base, image("i", "inset", 100, 50, 60, 30)));
  expect(at(100, 50)).toEqual([0, 0, 200, 255]);
  expect(at(159, 79)).toEqual([59, 29, 200, 255]);
  expect(at(99, 50)).toEqual([99, 50, 40, 255]);
  expect(at(160, 79)).toEqual([160, 79, 40, 255]);
});

test("layer order decides what is on top", () => {
  const doc = addObject(
    addObject(base, image("r", "red", 0, 0, 50, 50)),
    image("b", "blue", 25, 0, 50, 50),
  );
  expect(render(doc)(30, 10)).toEqual([0, 0, 255, 255]);
  expect(render(reorder(doc, "r", "front"))(30, 10)).toEqual([255, 0, 0, 255]);
});

test("layers outside the image enlarge it with a transparent background", () => {
  const at = render(addObject(base, image("r", "red", -25, -25, 50, 50)));
  expect(at(0, 0)).toEqual([255, 0, 0, 255]);
  expect(at(49, 49)).toEqual([255, 0, 0, 255]);
  expect(at(50, 50)).toEqual([25, 25, 40, 255]);
  expect(at(224, 124)).toEqual([199, 99, 40, 255]);
  expect(at(100, 10)).toEqual([0, 0, 0, 0]);
});

test("a crop cuts layers off", () => {
  const doc = addObject(base, image("r", "red", -25, -25, 50, 50));
  const at = render({ ...doc, crop: { x: 0, y: 0, width: 200, height: 100 } });
  expect(at(24, 24)).toEqual([255, 0, 0, 255]);
  expect(at(25, 25)).toEqual([25, 25, 40, 255]);
});

const arrow = (start: ArrowHead, end: ArrowHead, headSize = 100) =>
  render(
    addObject(base, {
      id: "a",
      type: "arrow",
      a: { x: 20, y: 50 },
      b: { x: 150, y: 50 },
      color: "#ffffff",
      size: 6,
      start,
      end,
      headSize,
    }),
  );

test("every arrow head ends exactly at its endpoint, at both ends", () => {
  for (const head of ARROW_HEADS.filter((h) => h !== "none")) {
    const at = arrow(head, head);
    // Unbroken line from one head into the other.
    for (let x = 24; x <= 146; x++) expect(at(x, 50)).toEqual([255, 255, 255, 255]);
    expect(at(18, 50)).toEqual([18, 50, 40, 255]);
    expect(at(152, 50)).toEqual([152, 50, 40, 255]);
  }
});

test("the ends are independent and the head size scales only the heads", () => {
  const at = arrow("none", "square");
  expect(at(140, 42)).toEqual([255, 255, 255, 255]);
  expect(at(30, 42)).toEqual([30, 42, 40, 255]);
  const large = arrow("none", "square", 200);
  expect(large(140, 34)).toEqual([255, 255, 255, 255]);
  expect(large(80, 45)).toEqual([80, 45, 40, 255]);
});

test("box outline has the chosen width and leaves the inside alone", () => {
  const at = render(
    addObject(base, {
      id: "r",
      type: "rect",
      box: { x: 20, y: 20, width: 60, height: 40 },
      color: "#ffffff",
      size: 4,
    }),
  );
  expect(at(18, 40)).toEqual([255, 255, 255, 255]);
  expect(at(21, 40)).toEqual([255, 255, 255, 255]);
  expect(at(17, 40)).toEqual([17, 40, 40, 255]);
  expect(at(22, 40)).toEqual([22, 40, 40, 255]);
});

test("step markers are filled around their center", () => {
  const doc = addStep(base, {
    id: "s",
    at: { x: 100, y: 50 },
    color: "#ff0000",
    size: 20,
    digits: 100,
    shape: "square",
  });
  expect(render(doc)(83, 50)).toEqual([255, 0, 0, 255]);
  expect(render(doc)(79, 50)).toEqual([79, 50, 40, 255]);
});

test("the number size changes the digits but not the marker", () => {
  const white = (digits: number) => {
    const at = render(
      addStep(base, {
        id: "s",
        at: { x: 100, y: 50 },
        color: "#ff0000",
        size: 40,
        digits,
        shape: "square",
      }),
    );
    let count = 0;
    for (let y = 11; y < 90; y++)
      for (let x = 61; x < 140; x++) if ((at(x, y)[1] ?? 0) > 128) count++;
    return { count, edge: at(62, 50) };
  };
  expect(white(150).count).toBeGreaterThan(white(60).count * 3);
  expect(white(150).edge).toEqual(white(60).edge);
});

test("a document survives JSON", () => {
  const doc = addObject(base, image("i", "inset", 1, 2, 3, 4));
  expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
});
