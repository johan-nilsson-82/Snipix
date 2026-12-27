import { viewRect } from "./doc";
import { distance } from "./geometry";
import type { Annotation, Doc, Point, Rect, StepObject, TextObject } from "./types";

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
      drawArrow(ctx, object.a, object.b, object.size, object.head);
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

function drawArrow(ctx: Context, a: Point, b: Point, size: number, head: string) {
  const length = distance(a, b);
  if (length === 0) return;
  const headLength = Math.min(Math.max(size * 3.6, 12), length * (head === "double" ? 0.5 : 1));
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  // Work along the x axis: tail at 0, tip exactly at `length`.
  ctx.translate(a.x, a.y);
  ctx.rotate(angle);
  const spread = headLength * 0.48;
  if (head === "open") {
    // Pulled back by the miter so the visible point ends on the endpoint.
    const slope = Math.atan2(spread, headLength);
    const tip = length - Math.min(size / 2 / Math.sin(slope), length / 2);
    ctx.lineJoin = "miter";
    polyline(ctx, [
      { x: 0, y: 0 },
      { x: tip, y: 0 },
    ]);
    polyline(ctx, [
      { x: tip - headLength, y: -spread },
      { x: tip, y: 0 },
      { x: tip - headLength, y: spread },
    ]);
    return;
  }
  const inset = headLength * 0.8;
  const start = head === "double" ? inset : 0;
  ctx.lineCap = "butt";
  if (length - inset > start) {
    if (head !== "double") {
      ctx.beginPath();
      ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    polyline(ctx, [
      { x: start, y: 0 },
      { x: length - inset, y: 0 },
    ]);
  }
  triangle(ctx, length, length - headLength, spread);
  if (head === "double") triangle(ctx, 0, headLength, spread);
}

function triangle(ctx: Context, tip: number, back: number, spread: number) {
  ctx.beginPath();
  ctx.moveTo(tip, 0);
  ctx.lineTo(back, -spread);
  ctx.lineTo(back, spread);
  ctx.closePath();
  ctx.fill();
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
