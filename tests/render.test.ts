import { describe, expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { paintedBounds, setTextMeasure } from "../src/core/bounds";
import { addObject, addStep, createDoc, reorder, viewRect } from "../src/core/doc";
import {
  type Context,
  drawObject,
  drawShadowed,
  type ImageSource,
  renderDoc,
  setCanvasFactory,
  shadowMargin,
} from "../src/core/render";
import {
  type Annotation,
  ARROW_HEADS,
  type ArrowHead,
  type Doc,
  type RedactLook,
  type StepLook,
  type StepObject,
} from "../src/core/types";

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

setTextMeasure(createCanvas(1, 1).getContext("2d") as unknown as Context);

setCanvasFactory((w, h) => createCanvas(w, h).getContext("2d") as unknown as Context);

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
    look: "flat",
    ink: null,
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
        look: "flat",
        ink: null,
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

describe("number styles", () => {
  const marker = (look: StepLook, x = 100, ink: string | null = null) =>
    addStep(base, {
      id: "s",
      at: { x, y: 50 },
      color: "#ff0000",
      size: 20,
      digits: 100,
      shape: "circle",
      look,
      ink,
    });

  test("only the flat one has no shadow", () => {
    const untouched = [100, 74, 40, 255];
    expect(render(marker("flat"))(100, 74)).toEqual(untouched);
    for (const look of ["shadow", "ring", "raised"] as const) {
      expect(render(marker(look))(100, 74)[1]).toBeLessThan(64);
    }
  });

  test("the ring is white and the rest keeps its color", () => {
    expect(render(marker("ring"))(81, 50)).toEqual([255, 255, 255, 255]);
    expect(render(marker("ring"))(86, 50)).toEqual([255, 0, 0, 255]);
    expect(render(marker("shadow"))(82, 50)).toEqual([255, 0, 0, 255]);
  });

  test("the digits can have their own color", () => {
    const count = (ink: string | null, color: number[]) => {
      const at = render(marker("flat", 100, ink));
      let found = 0;
      for (let y = 36; y < 64; y++)
        for (let x = 86; x < 114; x++) if (Bun.deepEquals(at(x, y), [...color, 255])) found++;
      return found;
    };
    expect(count(null, [255, 255, 255])).toBeGreaterThan(20);
    expect(count("#0000ff", [0, 0, 255])).toBe(count(null, [255, 255, 255]));
    expect(count("#0000ff", [255, 255, 255])).toBe(0);
  });

  test("a shadow has the same size at every zoom", () => {
    const dark = (zoom: number) => {
      const ctx = createCanvas(200 * zoom, 100 * zoom).getContext("2d");
      ctx.scale(zoom, zoom);
      drawObject(ctx as unknown as Context, marker("shadow").objects[0] as StepObject, images);
      return ctx.getImageData(100 * zoom, 76 * zoom, 1, 1).data[3] ?? 0;
    };
    expect(dark(1)).toBeGreaterThan(20);
    expect(Math.abs(dark(1) - dark(4))).toBeLessThan(12);
  });

  test("a shadow does not enlarge the picture, unless the marker does", () => {
    expect(viewRect(marker("shadow", 179))).toEqual(viewRect(base));
    const out = viewRect(marker("shadow", 190));
    expect(out.width).toBeGreaterThan(viewRect(marker("flat", 190)).width + 8);
    const at = render(marker("shadow", 190));
    expect(at(out.width - 1, 53)[3]).toBeLessThan(12);
  });
});

test("a document survives JSON", () => {
  const doc = addObject(base, image("i", "inset", 1, 2, 3, 4));
  expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
});

test("the bounds match what is really painted", () => {
  const style = { id: "o", color: "#ff0000", size: 14 };
  const a = { x: 150, y: 160 };
  const font = { font: "Times New Roman", bold: false, italic: false, underline: true };
  const plain = { bubble: "none", fill: "#ffffff", outline: null, tail: null } as const;
  const tails = [
    null,
    { x: 40, y: 60 },
    { x: 330, y: 380 },
    { x: 370, y: 190 },
    { x: 200, y: 180 },
  ];
  const box = { ...a, width: 90, height: 60 };
  const objects: Parameters<typeof drawObject>[1][] = [
    { ...style, type: "line", a, b: { x: 260, y: 230 } },
    { ...style, type: "pen", points: [a, { x: 200, y: 90 }, { x: 250, y: 260 }] },
    { ...style, type: "marker", points: [a, { x: 210, y: 150 }, { x: 190, y: 240 }], size: 40 },
    { ...style, type: "marker", points: [a], size: 40 },
    { ...style, type: "rect", box },
    { ...style, type: "highlight", box },
    { ...style, ...font, ...plain, type: "text", at: a, text: "fjord", size: 60 },
    { ...style, ...font, ...plain, type: "text", at: a, text: "jf\nÅgf", size: 60, italic: true },
    {
      ...style,
      type: "step",
      at: a,
      digits: 100,
      shape: "square",
      look: "flat",
      ink: null,
      sequence: 0,
      n: 1,
    },
  ];
  for (const head of ARROW_HEADS) {
    for (const b of [
      { x: 300, y: 160 },
      { x: 90, y: 290 },
      { x: 240, y: 70 },
    ]) {
      objects.push({ ...style, type: "arrow", a, b, start: "none", end: head, headSize: 150 });
      objects.push({ ...style, type: "arrow", a, b, start: head, end: head, headSize: 60 });
    }
  }
  for (const bubble of ["cartoon", "square"] as const) {
    for (const tail of tails) {
      const text = { text: "Hello\nyou", size: 30, bubble, fill: "#ffffff", outline: null, tail };
      objects.push({ ...style, ...font, ...text, type: "text", at: a });
    }
  }
  for (const object of objects) {
    const ctx = createCanvas(400, 400).getContext("2d");
    drawObject(ctx as unknown as Context, object, images);
    const { data } = ctx.getImageData(0, 0, 400, 400);
    let [left, top, right, bottom] = [400, 400, 0, 0];
    for (let i = 0; i < 400 * 400; i++) {
      if ((data[i * 4 + 3] ?? 0) < 40) continue;
      const [x, y] = [i % 400, Math.floor(i / 400)];
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
    const bounds = paintedBounds(object);
    const errors = [
      bounds.x - left,
      bounds.y - top,
      right - bounds.x - bounds.width,
      bottom - bounds.y - bounds.height,
    ];
    // Positive: something is cut off. Very negative: an unneeded margin.
    const worst = { ...object, errors };
    expect(Math.max(...errors), JSON.stringify(worst)).toBeLessThanOrEqual(1);
    if (object.type === "text" && object.bubble === "none") continue; // its box includes the line spacing
    expect(Math.min(...errors), JSON.stringify(worst)).toBeGreaterThanOrEqual(-2);
  }
});

test("a shadow leaves the picture untouched and fits its margin", () => {
  const { left, top, right, bottom } = shadowMargin;
  const [width, height] = [200 + left + right, 100 + top + bottom];
  const ctx = createCanvas(width, height).getContext("2d");
  drawShadowed(ctx as unknown as Context, images.get("base") as ImageSource);
  const at = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
  expect(at(left, top)).toEqual([0, 0, 40, 255]);
  expect(at(left + 199, top + 99)).toEqual([199, 99, 40, 255]);
  const alpha = (x: number, y: number) => at(x, y)[3] ?? 0;
  expect(alpha(left + 201, top + 50)).toBeGreaterThan(60);
  expect(alpha(left + 201, top + 50)).toBeGreaterThan(alpha(left - 2, top + 50));
  for (const [x, y] of [
    [0, height / 2],
    [width - 1, height / 2],
    [width / 2, 0],
    [width / 2, height - 1],
  ] as const) {
    expect(alpha(x, y)).toBeLessThanOrEqual(3);
  }
});

test("a bubble's outline follows the text color until it gets its own", () => {
  const outlinePixel = (outline: string | null) => {
    const ctx = createCanvas(400, 400).getContext("2d");
    drawObject(
      ctx as unknown as Context,
      {
        id: "o",
        type: "text",
        at: { x: 100, y: 100 },
        text: "Hi",
        size: 50,
        color: "#ff0000",
        ...{ font: "Arial", bold: false, italic: false, underline: false },
        ...{ bubble: "square", fill: "#ffff00", outline, tail: { x: 90, y: 300 } },
      },
      images,
    );
    // The top edge of the bubble lies 0.3 text sizes above the text.
    return [...ctx.getImageData(110, 85, 1, 1).data];
  };
  expect(outlinePixel(null)).toEqual([255, 0, 0, 255]);
  expect(outlinePixel("#0000ff")).toEqual([0, 0, 255, 255]);
});

test("a marker crossing itself is not darker and keeps what is below readable", () => {
  const points = [
    { x: 40, y: 50 },
    { x: 150, y: 50 },
    { x: 150, y: 60 },
    { x: 40, y: 50 },
    { x: 150, y: 40 },
  ];
  const at = render(
    addObject(base, { id: "m", type: "marker", points, color: "#ffe14d", size: 30 }),
  );
  // Each channel is multiplied with the color exactly once.
  const [r = 0, g = 0, b = 0] = at(90, 50);
  expect(Math.abs(r - 90)).toBeLessThanOrEqual(1);
  expect(Math.abs(g - (50 * 225) / 255)).toBeLessThanOrEqual(1);
  expect(Math.abs(b - (40 * 77) / 255)).toBeLessThanOrEqual(1);
  expect(at(90, 90)).toEqual([90, 90, 40, 255]);
});

const redact = (id: string, look: RedactLook, x: number, y: number, w: number, h: number) =>
  ({ id, type: "redact", look, size: 20, box: { x, y, width: w, height: h } }) satisfies Annotation;

test("pixelating leaves only averages of blocks, and nothing outside changes", () => {
  // 50 wide does not divide by 20: two blocks of 25 rather than a 10 pixel leftover.
  const at = render(addObject(base, redact("r", "pixelate", 10, 20, 50, 40)));
  const colors = new Set<string>();
  for (let x = 10; x < 60; x++) for (let y = 20; y < 60; y++) colors.add(at(x, y).join());
  expect(colors.size).toBe(4);
  expect(at(10, 20)).toEqual([22, 30, 40, 255]);
  expect(at(34, 39)).toEqual(at(10, 20));
  for (const [x, y] of [
    [9, 20],
    [60, 59],
    [10, 19],
    [59, 60],
  ] as const) {
    expect(at(x, y)).toEqual([x, y, 40, 255]);
  }
});

test.each(["pixelate", "blur", "solid"] as const)(
  "%s: pictures with equal averages look the same",
  (look) => {
    // Two different secrets with the same average in every block of 20 pixels.
    const secret = (cell: number) => {
      const canvas = createCanvas(80, 40);
      const ctx = canvas.getContext("2d");
      for (let x = 0; x < 80; x += cell) {
        for (let y = 0; y < 40; y += cell) {
          ctx.fillStyle = (x + y) % (cell * 2) === 0 ? "#000000" : "#ffffff";
          ctx.fillRect(x, y, cell, cell);
        }
      }
      return canvas as unknown as ImageSource;
    };
    const shown = [2, 10].map((cell) => {
      const ctx = createCanvas(80, 40).getContext("2d");
      const doc = addObject(createDoc("secret", 80, 40), redact(`s${cell}`, look, 0, 0, 80, 40));
      renderDoc(ctx as unknown as Context, doc, new Map([["secret", secret(cell)]]));
      return [...ctx.getImageData(0, 0, 80, 40).data];
    });
    expect(shown[0]).toEqual(shown[1]);
  },
);

test("hiding covers annotations beneath it, not those above", () => {
  const hidden = addObject(
    addObject(base, image("a", "red", 20, 20, 40, 40)),
    redact("r", "pixelate", 20, 20, 40, 40),
  );
  expect(render(hidden)(30, 30)).toEqual([255, 0, 0, 255]);
  expect(render(reorder(hidden, "r", "back"))(30, 30)).toEqual([255, 0, 0, 255]);
  const above = render(addObject(hidden, image("b", "blue", 30, 30, 5, 5)));
  expect(above(32, 32)).toEqual([0, 0, 255, 255]);
  expect(above(40, 40)).toEqual([255, 0, 0, 255]);
});

test("hiding past the edge neither enlarges the picture nor fades its border", () => {
  const doc = addObject(base, redact("r", "blur", -30, -30, 100, 100));
  expect(viewRect(doc)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  expect(render(doc)(0, 0)[3]).toBe(255);
  const cropped = addObject(
    { ...base, crop: { x: 50, y: 50, width: 50, height: 50 } },
    redact("c", "solid", 0, 0, 60, 60),
  );
  expect(viewRect(cropped)).toEqual({ x: 50, y: 50, width: 50, height: 50 });
  expect(render(cropped)(9, 9)).toEqual([26, 26, 26, 255]);
  expect(render(cropped)(10, 10)).toEqual([60, 60, 40, 255]);
});

test("nothing shines through where the picture is transparent", () => {
  // A quarter of the hidden area is covered, so the average is mostly transparent.
  const wide = addObject(base, image("i", "red", 180, 90, 40, 40));
  const at = render(addObject(wide, { ...redact("r", "pixelate", 200, 100, 20, 30), size: 100 }));
  expect(at(201, 101)).toEqual([255, 0, 0, 255]);
  const half = render(
    addObject(wide, { ...redact("r2", "pixelate", 180, 100, 40, 30), size: 100 }),
  );
  expect(half(181, 101)).toEqual(half(219, 129));
  const partly = render(
    addObject(wide, { ...redact("r3", "pixelate", 160, 100, 60, 30), size: 100 }),
  );
  expect(partly(161, 101)[3]).toBe(170);
  expect(partly(200, 110)).toEqual(partly(161, 101));
});

test("many overlapping hidden areas stay fast", () => {
  let doc = base;
  for (let i = 0; i < 40; i++) doc = addObject(doc, redact(`r${i}`, "blur", i, i, 60, 40));
  const started = performance.now();
  render(doc);
  expect(performance.now() - started).toBeLessThan(2000);
});
