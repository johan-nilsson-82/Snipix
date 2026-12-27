export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  width: number;
  height: number;
}

export const ARROW_HEADS = [
  "none",
  "triangle",
  "barbed",
  "open",
  "circle",
  "square",
  "diamond",
  "bar",
] as const;
export type ArrowHead = (typeof ARROW_HEADS)[number];
export type StepShape = "circle" | "square";
export type StepLook = "shadow" | "ring" | "raised" | "flat";

interface Base {
  id: string;
}
/** Drawn from `a` to `b`; `headSize` is in percent of the size that suits the line. */
export interface ArrowObject extends Base {
  type: "arrow";
  a: Point;
  b: Point;
  color: string;
  size: number;
  start: ArrowHead;
  end: ArrowHead;
  headSize: number;
}
export interface LineObject extends Base {
  type: "line";
  a: Point;
  b: Point;
  color: string;
  size: number;
}
export interface RectObject extends Base {
  type: "rect";
  box: Rect;
  color: string;
  size: number;
}
export type Highlighter = "box" | "marker";
export interface HighlightObject extends Base {
  type: "highlight";
  box: Rect;
  color: string;
}
/** Freehand stroke of a highlighter pen; `size` is the height of its tip. */
export interface MarkerObject extends Base {
  type: "marker";
  points: Point[];
  color: string;
  size: number;
}
export type RedactLook = "pixelate" | "blur" | "solid";
/** Hides everything beneath it; `size` is how coarse the result is. */
export interface RedactObject extends Base {
  type: "redact";
  box: Rect;
  look: RedactLook;
  size: number;
}
export interface PenObject extends Base {
  type: "pen";
  points: Point[];
  color: string;
  size: number;
}
export interface FontStyle {
  font: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}
export type BubbleShape = "none" | "cartoon" | "square";
export interface BubbleStyle {
  bubble: BubbleShape;
  /** Background of the bubble. */
  fill: string;
  /** Color of the bubble's outline; null follows the color of the text. */
  outline: string | null;
}
/** `at` is the top left of the text; a bubble lies around it. */
export interface TextObject extends Base, FontStyle, BubbleStyle {
  type: "text";
  at: Point;
  text: string;
  /** Tip of the bubble's tail; null until it is moved. */
  tail: Point | null;
  color: string;
  size: number;
}
/** `at` is the center, `size` the radius, `n` the number, `digits` its size in percent. */
export interface StepObject extends Base {
  type: "step";
  at: Point;
  color: string;
  size: number;
  digits: number;
  shape: StepShape;
  look: StepLook;
  /** Color of the digits; null picks black or white, whichever is readable. */
  ink: string | null;
  sequence: number;
  n: number;
}
/** Refers to untouched source pixels; only `box` changes when resized. */
export interface ImageObject extends Base {
  type: "image";
  box: Rect;
  imageId: string;
}

export type Annotation =
  | ArrowObject
  | LineObject
  | RectObject
  | HighlightObject
  | MarkerObject
  | RedactObject
  | PenObject
  | TextObject
  | StepObject
  | ImageObject;

/**
 * Plain JSON and never mutated. Coordinates are pixels of the base image, whose
 * top left is 0, 0. Objects may lie outside it and enlarge the picture.
 * `objects` is in drawing order, back to front.
 */
export interface Doc {
  imageId: string;
  width: number;
  height: number;
  crop: Rect | null;
  objects: Annotation[];
  /** First number of each step sequence; the last one receives new steps. */
  sequenceStarts: number[];
}
