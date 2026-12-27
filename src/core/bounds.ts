import { bubbleBody, bubbleOutline } from "./bubble";
import { distance } from "./geometry";
import { markerTip } from "./marker";
import type {
  Annotation,
  ArrowHead,
  ArrowObject,
  FontStyle,
  Point,
  Rect,
  TextObject,
} from "./types";

const FALLBACK = 'system-ui, -apple-system, Ubuntu, "Noto Sans", sans-serif';
export const DEFAULT_FONT: FontStyle = {
  font: "Segoe UI",
  bold: true,
  italic: false,
  underline: false,
};
export const LINE_HEIGHT = 1.25;
/** CSS font. Weight 600 becomes 700 in families that have no semibold. */
export const textFont = (size: number, { font, bold, italic }: FontStyle = DEFAULT_FONT) =>
  `${italic ? "italic " : ""}${bold ? 600 : 400} ${size}px "${font}", ${FALLBACK}`;

type Measure = Pick<CanvasRenderingContext2D, "font" | "textBaseline" | "measureText">;
let measure: Measure | null = null;
/** Text can only be measured by a canvas, which the platform has to provide. */
export const setTextMeasure = (context: Measure) => {
  measure = context;
};

function measureLines(object: TextObject) {
  const lines = object.text.split("\n");
  if (!measure) return lines.map((line) => ({ width: line.length * object.size * 0.6 }));
  measure.font = textFont(object.size, object);
  measure.textBaseline = "alphabetic";
  return lines.map((line) => (measure as Measure).measureText(line));
}

export function textBox(object: TextObject): Rect {
  const lines = measureLines(object);
  const width = Math.max(...lines.map((line) => line.width));
  return { ...object.at, width, height: lines.length * object.size * LINE_HEIGHT };
}

/** Where the speech bubble of a text lies, or null if it has none. */
export function bubbleOf(object: TextObject) {
  const { bubble, size } = object;
  if (bubble === "none") return null;
  const body = bubbleBody(textBox(object), size, bubble);
  const tail = object.tail ?? {
    x: body.x + body.width * 0.2,
    y: body.y + body.height + size * 1.2,
  };
  const outline = bubbleOutline(body, size, bubble, tail);
  return { body, tail, outline, lineWidth: Math.max(1.5, size * 0.08) };
}

/** Baseline below the top of a line, placed as in a CSS text box, so typed text stays put. */
export function baseline(line: Partial<TextMetrics>, size: number): number {
  const { fontBoundingBoxAscent: up = size * 0.9, fontBoundingBoxDescent: down = size * 0.25 } =
    line;
  return (size * LINE_HEIGHT + up - down) / 2;
}

/** The text box plus slanted or tall letters that reach out of it. */
function textBounds(object: TextObject): Rect {
  const bubble = bubbleOf(object);
  if (bubble) return around(bubble.outline.map((p) => ({ ...p, r: bubble.lineWidth / 2 })));
  const { x, y } = object.at;
  const box = textBox(object);
  return measureLines(object).reduce<Rect>((area, line, i) => {
    if (!("actualBoundingBoxLeft" in line)) return area;
    const base = y + i * object.size * LINE_HEIGHT + baseline(line, object.size);
    const left = Math.min(area.x, x - line.actualBoundingBoxLeft);
    const up = Math.min(area.y, base - line.actualBoundingBoxAscent);
    const right = Math.max(area.x + area.width, x + line.actualBoundingBoxRight);
    const down = Math.max(area.y + area.height, base + line.actualBoundingBoxDescent);
    return { x: left, y: up, width: right - left, height: down - up };
  }, box);
}

export function arrowHeadLength({ a, b, size, start, end, headSize }: ArrowObject): number {
  const heads = Number(start !== "none") + Number(end !== "none");
  const wanted = (Math.max(size * 3.6, 12) * headSize) / 100;
  return Math.min(wanted, distance(a, b) / Math.max(1, heads));
}

/** Half the width of a head compared to its length. */
export const HEAD_WIDTH = 0.48;

/** Corners of a filled head that points along +x and ends at 0. */
export function headPolygon(head: ArrowHead, length: number, size: number): Point[] {
  const half = length * HEAD_WIDTH;
  const mirrored = (...points: [number, number][]) =>
    [...points, ...points.toReversed().map(([x, y]) => [x, -y])].map(([x = 0, y = 0]) => ({
      x,
      y,
    }));
  switch (head) {
    case "triangle":
      return mirrored([0, 0], [-length, -half]);
    case "barbed":
      return mirrored([0, 0], [-length, -half], [-length * 0.7, 0]);
    case "diamond":
      return mirrored([0, 0], [-length / 2, -half], [-length, 0]);
    case "square":
      return mirrored([0, -half], [-half * 2, -half]);
    case "bar":
      return mirrored([0, -half], [-size, -half]);
    default:
      return [];
  }
}

/** Smallest rectangle around discs of radius `r`. */
function around(discs: (Point & { r: number })[]): Rect {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y, r } of discs) {
    left = Math.min(left, x - r);
    top = Math.min(top, y - r);
    right = Math.max(right, x + r);
    bottom = Math.max(bottom, y + r);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function arrowBounds(arrow: ArrowObject): Rect {
  const { a, b, size } = arrow;
  const length = arrowHeadLength(arrow);
  const half = length * HEAD_WIDTH;
  const headAt = (head: ArrowHead, tip: Point, from: Point) => {
    const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const place = (x: number, y: number, r: number) => ({
      x: tip.x + x * cos - y * sin,
      y: tip.y + x * sin + y * cos,
      r,
    });
    if (head === "none") return [place(0, 0, size / 2)];
    if (head === "circle") return [place(-half, 0, half)];
    if (head === "open") {
      const back = openHeadTip(length, size) - length;
      return [place(0, 0, 0), place(back, -half, size / 2), place(back, half, size / 2)];
    }
    return headPolygon(head, length, size).map((p) => place(p.x, p.y, 0));
  };
  return around([...headAt(arrow.start, a, b), ...headAt(arrow.end, b, a)]);
}

/** Where the stroke of an open head bends, so that its mitered point ends at 0. */
export const openHeadTip = (length: number, size: number) =>
  -Math.min(size / 2 / Math.sin(Math.atan2(HEAD_WIDTH, 1)), length / 2);

/** Shadow under a number, relative to the size of its marker. */
export const STEP_SHADOW = { x: 0.08, y: 0.16, blur: 0.5, color: "rgba(0, 0, 0, 0.55)" };

/** The soft shadow around a number, or null without one. */
export function shadowBounds(object: Annotation): Rect | null {
  if (object.type !== "step" || object.look === "flat") return null;
  const { at, size } = object;
  const { x, y, blur } = STEP_SHADOW;
  return around([{ x: at.x + x * size, y: at.y + y * size, r: size * (1 + blur) }]);
}

/** Everything an annotation paints, including line width and arrow heads, but not a shadow. */
export function paintedBounds(object: Annotation): Rect {
  switch (object.type) {
    case "arrow":
      return arrowBounds(object);
    case "line":
      return around([object.a, object.b].map((p) => ({ ...p, r: object.size / 2 })));
    case "pen":
      return around(object.points.map((p) => ({ ...p, r: object.size / 2 })));
    case "marker": {
      const tip = markerTip(object.size);
      return around(
        object.points.flatMap((p) => tip.map((t) => ({ x: p.x + t.x, y: p.y + t.y, r: 0 }))),
      );
    }
    case "step":
      return around([{ ...object.at, r: object.size }]);
    case "text":
      return textBounds(object);
    case "rect": {
      const { x, y, width, height } = object.box;
      const { size } = object;
      return { x: x - size / 2, y: y - size / 2, width: width + size, height: height + size };
    }
    default:
      return object.box;
  }
}
