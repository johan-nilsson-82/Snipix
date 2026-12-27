import {
  arrowHeadLength,
  baseline,
  bubbleOf,
  HEAD_WIDTH,
  headPolygon,
  LINE_HEIGHT,
  openHeadTip,
  paintedBounds,
  STEP_SHADOW,
  shadowBounds,
  textFont,
} from "./bounds";
import { contentRect, viewRect } from "./doc";
import { cropRect, distance, intersects } from "./geometry";
import { markerShapes } from "./marker";
import { hidePixels } from "./redact";
import type {
  Annotation,
  ArrowHead,
  ArrowObject,
  Doc,
  Point,
  Rect,
  RedactObject,
  StepObject,
  TextObject,
} from "./types";

/**
 * The only place annotations are drawn. The editor uses the same functions at
 * screen scale, so an export cannot look different from the preview.
 */
export type Context = CanvasRenderingContext2D;
export type ImageSource = CanvasImageSource & { width: number; height: number };
export type ImageLookup = ReadonlyMap<string, ImageSource>;

export function renderDoc(ctx: Context, doc: Doc, images: ImageLookup) {
  paint(ctx, doc, doc.objects, viewRect(doc), images);
}

/** Draws the base image and `objects`, with the corner of `area` at 0, 0. */
function paint(ctx: Context, doc: Doc, objects: Annotation[], area: Rect, images: ImageLookup) {
  ctx.save();
  ctx.translate(-area.x, -area.y);
  const base = images.get(doc.imageId);
  if (base) ctx.drawImage(base, 0, 0);
  for (const object of objects) {
    if (object.type === "redact") drawRedaction(ctx, object, doc, images);
    else drawObject(ctx, object, images);
  }
  ctx.restore();
}

let newCanvas: (width: number, height: number) => Context;
/** Hiding needs a canvas to work on, which differs between browser and tests. */
export const setCanvasFactory = (create: typeof newCanvas) => {
  newCanvas = create;
};

/** Finished results. Objects never change, so one stays valid while all it covers is the same. */
interface Patch {
  below: Annotation[];
  area: Rect;
  imageId: string;
  canvas: ImageSource;
  opaque: boolean;
}
const patches = new WeakMap<RedactObject, Patch>();

/**
 * Replaces what lies beneath. This is worked out from the picture's own pixels,
 * never from the screen, so the zoom level makes no difference.
 */
export function drawRedaction(ctx: Context, object: RedactObject, doc: Doc, images: ImageLookup) {
  const area = cropRect(object.box, contentRect(doc));
  if (!area) return;
  const { x, y, width, height } = area;
  if (object.look === "solid") {
    ctx.save();
    ctx.fillStyle = "#1a1a1a";
    ctx.fillRect(x, y, width, height);
    ctx.restore();
    return;
  }
  const index = doc.objects.findIndex((o) => o.id === object.id);
  const below = doc.objects
    .slice(0, index < 0 ? undefined : index)
    .filter((o) => intersects(shadowBounds(o) ?? paintedBounds(o), area));
  let patch = patches.get(object);
  if (
    !patch ||
    patch.imageId !== doc.imageId ||
    !sameRect(patch.area, area) ||
    patch.below.length !== below.length ||
    patch.below.some((o, i) => o !== below[i])
  ) {
    const work = newCanvas(width, height);
    paint(work, doc, below, area, images);
    const pixels = work.getImageData(0, 0, width, height);
    const smooth = object.look === "blur";
    const opaque = hidePixels(pixels.data, width, height, object.size, smooth);
    work.putImageData(pixels, 0, 0);
    patch = { below, area, imageId: doc.imageId, canvas: work.canvas, opaque };
    patches.set(object, patch);
  }
  // The original must not show through where the picture is transparent.
  if (!patch.opaque) ctx.clearRect(x, y, width, height);
  ctx.drawImage(patch.canvas, x, y);
}

const sameRect = (a: Rect, b: Rect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

export function drawObject(
  ctx: Context,
  object: Exclude<Annotation, RedactObject>,
  images: ImageLookup,
) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if ("color" in object) ctx.strokeStyle = ctx.fillStyle = object.color;
  if ("size" in object) ctx.lineWidth = object.size;
  switch (object.type) {
    case "arrow":
      drawArrow(ctx, object);
      break;
    case "line":
      polyline(ctx, [object.a, object.b]);
      break;
    case "pen":
      polyline(ctx, object.points);
      break;
    case "rect": {
      const { x, y, width, height } = object.box;
      ctx.lineJoin = "miter";
      ctx.strokeRect(x, y, width, height);
      break;
    }
    case "highlight": {
      const { x, y, width, height } = object.box;
      ctx.globalCompositeOperation = "multiply";
      ctx.fillRect(x, y, width, height);
      break;
    }
    case "marker":
      ctx.globalCompositeOperation = "multiply";
      ctx.beginPath();
      for (const shape of markerShapes(object.points, object.size)) {
        shape.forEach((p, i) => {
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
      }
      ctx.fill();
      break;
    case "text":
      drawText(ctx, object);
      break;
    case "step":
      drawStep(ctx, object);
      break;
    case "image": {
      const source = images.get(object.imageId);
      const { x, y, width, height } = object.box;
      ctx.imageSmoothingQuality = "high";
      if (source) ctx.drawImage(source, x, y, width, height);
      break;
    }
  }
  ctx.restore();
}

/** The speech bubble behind a text, if it has one. */
export function drawBubble(ctx: Context, object: TextObject) {
  const bubble = bubbleOf(object);
  if (!bubble) return;
  ctx.save();
  ctx.beginPath();
  for (const p of bubble.outline) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.fillStyle = object.fill;
  ctx.strokeStyle = object.outline ?? object.color;
  ctx.lineWidth = bubble.lineWidth;
  ctx.lineJoin = "round";
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawText(ctx: Context, object: TextObject) {
  const { at, size, underline } = object;
  drawBubble(ctx, object);
  ctx.font = textFont(size, object);
  ctx.textBaseline = "alphabetic";
  const lines = object.text.split("\n").map((line) => ({ line, metrics: ctx.measureText(line) }));
  const widest = Math.max(...lines.map(({ metrics }) => metrics.width));
  lines.forEach(({ line, metrics }, i) => {
    const x = at.x + (object.bubble === "cartoon" ? (widest - metrics.width) / 2 : 0);
    const y = at.y + i * size * LINE_HEIGHT + baseline(metrics, size);
    ctx.fillText(line, x, y);
    if (underline) ctx.fillRect(x, y + size * 0.08, metrics.width, Math.max(1, size / 15));
  });
}

/** Drop shadow of a copied picture, in image pixels. */
export const SHADOW = { x: 5, y: 5, blur: 20, color: "rgba(0, 0, 0, 0.5)" };
const SHADOW_REACH = Math.ceil(SHADOW.blur * 1.4);

/** Space the shadow needs on each side of a picture. */
export const shadowMargin = {
  left: SHADOW_REACH - SHADOW.x,
  top: SHADOW_REACH - SHADOW.y,
  right: SHADOW_REACH + SHADOW.x,
  bottom: SHADOW_REACH + SHADOW.y,
};

/** Draws `picture` with a shadow that follows its visible outline. */
export function drawShadowed(ctx: Context, picture: ImageSource) {
  ctx.save();
  ctx.shadowColor = SHADOW.color;
  ctx.shadowBlur = SHADOW.blur;
  ctx.shadowOffsetX = SHADOW.x;
  ctx.shadowOffsetY = SHADOW.y;
  ctx.drawImage(picture, shadowMargin.left, shadowMargin.top);
  ctx.restore();
}

function polyline(ctx: Context, points: Point[]) {
  const [first, ...rest] = points;
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (const p of rest) ctx.lineTo(p.x, p.y);
  if (rest.length === 0) ctx.lineTo(first.x, first.y);
  ctx.stroke();
}

function drawArrow(ctx: Context, arrow: ArrowObject) {
  const { a, b, size, start, end } = arrow;
  const length = distance(a, b);
  if (length === 0) return;
  const headLength = arrowHeadLength(arrow);
  // Work along the x axis, with `a` at 0 and `b` at `length`.
  ctx.translate(a.x, a.y);
  ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));

  ctx.save();
  ctx.rotate(Math.PI);
  const from = drawHead(ctx, start, headLength, size);
  ctx.restore();
  ctx.save();
  ctx.translate(length, 0);
  const to = length - drawHead(ctx, end, headLength, size);
  ctx.restore();

  ctx.lineCap = "butt";
  if (to > from) {
    polyline(ctx, [
      { x: from, y: 0 },
      { x: to, y: 0 },
    ]);
  }
}

/**
 * Draw a head pointing along +x with its foremost point exactly at 0. Returns
 * how far behind that point the line has to stop to stay hidden under it.
 */
function drawHead(ctx: Context, head: ArrowHead, length: number, size: number): number {
  const half = length * HEAD_WIDTH;
  const polygon = headPolygon(head, length, size);
  if (polygon.length > 0) {
    ctx.beginPath();
    for (const { x, y } of polygon) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
  }
  switch (head) {
    case "none":
      ctx.beginPath();
      ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
      ctx.fill();
      return 0;
    case "triangle":
      return length * 0.8;
    case "barbed":
      return length * 0.6;
    case "diamond":
      return length / 2;
    case "square":
      return half;
    case "circle":
      ctx.beginPath();
      ctx.arc(-half, 0, half, 0, Math.PI * 2);
      ctx.fill();
      return half;
    case "bar":
      return size / 2;
    case "open": {
      const tip = openHeadTip(length, size);
      ctx.lineJoin = "miter";
      polyline(ctx, [
        { x: tip - length, y: -half },
        { x: tip, y: 0 },
        { x: tip - length, y: half },
      ]);
      return -tip;
    }
  }
}

function drawStep(ctx: Context, step: StepObject) {
  const { at, size, digits, look, color, ink, n } = step;
  ctx.save();
  if (look !== "flat") {
    // Shadows ignore the zoom of the canvas, so it is applied here.
    const { a, b } = ctx.getTransform();
    const scale = Math.hypot(a, b) * size;
    ctx.shadowColor = STEP_SHADOW.color;
    ctx.shadowBlur = STEP_SHADOW.blur * scale;
    ctx.shadowOffsetX = STEP_SHADOW.x * scale;
    ctx.shadowOffsetY = STEP_SHADOW.y * scale;
  }
  if (look === "ring") ctx.fillStyle = "#ffffff";
  fillMarker(ctx, step, size);
  ctx.restore();

  if (look === "ring") fillMarker(ctx, step, size * 0.86);
  if (look === "raised") {
    const light = ctx.createLinearGradient(0, at.y - size, 0, at.y + size);
    light.addColorStop(0, "rgba(255, 255, 255, 0.28)");
    light.addColorStop(0.5, "rgba(255, 255, 255, 0)");
    light.addColorStop(1, "rgba(0, 0, 0, 0.18)");
    ctx.fillStyle = light;
    fillMarker(ctx, step, size);
  }

  const label = String(n);
  ctx.fillStyle = ink ?? readableOn(color);
  const fit = [1.15, 1.15, 0.8, 0.62][label.length - 1] ?? 0.5;
  const room = look === "ring" ? 0.9 : 1;
  ctx.font = textFont((size * fit * room * digits) / 100);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  // Center the digits themselves rather than the font's line box.
  const box = ctx.measureText(label);
  const offset = (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2;
  ctx.fillText(label, at.x, at.y + offset);
}

function fillMarker(ctx: Context, { at, shape }: StepObject, size: number) {
  ctx.beginPath();
  if (shape === "circle") ctx.arc(at.x, at.y, size, 0, Math.PI * 2);
  else ctx.roundRect(at.x - size, at.y - size, size * 2, size * 2, size * 0.25);
  ctx.fill();
}

export function readableOn(color: string): "#ffffff" | "#1a1a1a" {
  const value = Number.parseInt(color.slice(1), 16);
  const luma = 0.299 * ((value >> 16) & 255) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255);
  return luma > 160 ? "#1a1a1a" : "#ffffff";
}
