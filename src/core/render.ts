import { viewRect } from "./doc";
import { distance } from "./geometry";
import type {
  Annotation,
  ArrowHead,
  ArrowObject,
  Doc,
  Point,
  Rect,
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

const FONT_FAMILY = '"Segoe UI", system-ui, -apple-system, Ubuntu, "Noto Sans", sans-serif';
export const LINE_HEIGHT = 1.25;
export const textFont = (size: number) => `600 ${size}px ${FONT_FAMILY}`;

export function renderDoc(ctx: Context, doc: Doc, images: ImageLookup) {
  const view = viewRect(doc);
  ctx.save();
  ctx.translate(-view.x, -view.y);
  const base = images.get(doc.imageId);
  if (base) ctx.drawImage(base, 0, 0);
  for (const object of doc.objects) drawObject(ctx, object, images);
  ctx.restore();
}

export function drawObject(ctx: Context, object: Annotation, images: ImageLookup) {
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
    case "text":
      ctx.font = textFont(object.size);
      ctx.textBaseline = "top";
      object.text.split("\n").forEach((line, i) => {
        ctx.fillText(line, object.at.x, object.at.y + i * object.size * LINE_HEIGHT);
      });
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

function polyline(ctx: Context, points: Point[]) {
  const [first, ...rest] = points;
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (const p of rest) ctx.lineTo(p.x, p.y);
  if (rest.length === 0) ctx.lineTo(first.x, first.y);
  ctx.stroke();
}

function drawArrow(ctx: Context, { a, b, size, start, end, headSize }: ArrowObject) {
  const length = distance(a, b);
  if (length === 0) return;
  const heads = Number(start !== "none") + Number(end !== "none");
  const headLength = Math.min(
    (Math.max(size * 3.6, 12) * headSize) / 100,
    length / Math.max(1, heads),
  );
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
  const half = length * 0.48;
  const fill = (...points: [number, number][]) => {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
  };
  switch (head) {
    case "none":
      ctx.beginPath();
      ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
      ctx.fill();
      return 0;
    case "triangle":
      fill([0, 0], [-length, -half], [-length, half]);
      return length * 0.8;
    case "barbed":
      fill([0, 0], [-length, -half], [-length * 0.7, 0], [-length, half]);
      return length * 0.6;
    case "diamond":
      fill([0, 0], [-length / 2, -half], [-length, 0], [-length / 2, half]);
      return length / 2;
    case "square":
      fill([0, -half], [-half * 2, -half], [-half * 2, half], [0, half]);
      return half;
    case "circle":
      ctx.beginPath();
      ctx.arc(-half, 0, half, 0, Math.PI * 2);
      ctx.fill();
      return half;
    case "bar":
      fill([0, -half], [-size, -half], [-size, half], [0, half]);
      return size / 2;
    case "open": {
      // Pulled back by the miter so the visible point ends at 0.
      const miter = size / 2 / Math.sin(Math.atan2(half, length));
      const tip = -Math.min(miter, length / 2);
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

function drawStep(ctx: Context, { at, size, digits, shape, color, n }: StepObject) {
  const label = String(n);
  ctx.beginPath();
  if (shape === "circle") ctx.arc(at.x, at.y, size, 0, Math.PI * 2);
  else ctx.roundRect(at.x - size, at.y - size, size * 2, size * 2, size * 0.25);
  ctx.fill();
  ctx.fillStyle = readableOn(color);
  const fit = [1.15, 1.15, 0.8, 0.62][label.length - 1] ?? 0.5;
  ctx.font = textFont((size * fit * digits) / 100);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  // Center the digits themselves rather than the font's line box.
  const box = ctx.measureText(label);
  const offset = (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2;
  ctx.fillText(label, at.x, at.y + offset);
}

export function readableOn(color: string): "#ffffff" | "#1a1a1a" {
  const value = Number.parseInt(color.slice(1), 16);
  const luma = 0.299 * ((value >> 16) & 255) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255);
  return luma > 160 ? "#1a1a1a" : "#ffffff";
}

export function textBox(ctx: Context, object: TextObject): Rect {
  ctx.save();
  ctx.font = textFont(object.size);
  const lines = object.text.split("\n");
  const width = Math.max(...lines.map((line) => ctx.measureText(line).width));
  ctx.restore();
  return { ...object.at, width, height: lines.length * object.size * LINE_HEIGHT };
}
