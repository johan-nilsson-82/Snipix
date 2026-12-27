import { DEFAULT_FONT } from "../core/bounds";
import type {
  ArrowHead,
  BubbleShape,
  BubbleStyle,
  FontStyle,
  Highlighter,
  RedactLook,
  StepLook,
  StepShape,
} from "../core/types";
import type { IconName } from "./Icon";

export type Tool =
  | "select"
  | "arrow"
  | "line"
  | "rect"
  | "text"
  | "step"
  | "pen"
  | "highlight"
  | "redact"
  | "crop"
  | "ocr";

export const TOOLS: { id: Tool & IconName; label: string; key: string }[] = [
  { id: "select", label: "Select and move", key: "v" },
  { id: "arrow", label: "Arrow", key: "a" },
  { id: "line", label: "Line", key: "l" },
  { id: "rect", label: "Box", key: "r" },
  { id: "text", label: "Text", key: "t" },
  { id: "step", label: "Numbered step", key: "n" },
  { id: "pen", label: "Pen", key: "p" },
  { id: "highlight", label: "Highlight", key: "h" },
  { id: "redact", label: "Hide (blur or pixelate)", key: "b" },
  { id: "crop", label: "Crop", key: "c" },
  { id: "ocr", label: "Copy text from the picture", key: "x" },
];

export const STEP_LOOKS: Record<StepLook, string> = {
  shadow: "Shadow",
  ring: "White ring",
  raised: "Raised",
  flat: "Flat",
};

/** Style for the next annotation; sizes are image pixels. */
export interface Style extends FontStyle, BubbleStyle {
  color: string;
  stroke: number;
  text: number;
  step: number;
  digits: number;
  highlight: string;
  highlighter: Highlighter;
  marker: number;
  redact: number;
  look: RedactLook;
  start: ArrowHead;
  end: ArrowHead;
  headSize: number;
  shape: StepShape;
  stepLook: StepLook;
  /** Color of the digits; null picks a readable one. */
  ink: string | null;
  /** Tag of the language text is read in; empty for the best guess. */
  language: string;
  /** Copy pictures with a drop shadow. */
  shadow: boolean;
}

export const DEFAULT_STYLE: Style = {
  color: "#e5342b",
  stroke: 6,
  text: 32,
  step: 24,
  digits: 100,
  highlight: "#ffe14d",
  highlighter: "marker",
  marker: 32,
  redact: 24,
  look: "pixelate",
  start: "none",
  end: "triangle",
  headSize: 100,
  shape: "circle",
  language: "",
  shadow: true,
  stepLook: "shadow",
  ink: null,
  ...DEFAULT_FONT,
  bubble: "none",
  fill: "#ffffff",
  outline: null,
};

export const COLORS = [
  "#e5342b",
  "#ff8a1f",
  "#ffe14d",
  "#2fa84f",
  "#1f7ae0",
  "#8b3fd1",
  "#1a1a1a",
  "#ffffff",
];

export const BUBBLES: Record<BubbleShape, string> = {
  none: "None",
  cartoon: "Cartoon",
  square: "Square",
};

export const LOOKS: Record<RedactLook, string> = {
  pixelate: "Pixelate",
  blur: "Blur",
  solid: "Black out",
};

export const FONTS = [
  "Segoe UI",
  "Arial",
  "Calibri",
  "Cambria",
  "Comic Sans MS",
  "Consolas",
  "Courier New",
  "Georgia",
  "Impact",
  "Segoe Print",
  "Segoe Script",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Verdana",
];

export const SIZE_LIMITS = {
  stroke: [1, 60],
  text: [8, 300],
  step: [8, 200],
  marker: [6, 200],
  // Smaller blocks could leave text readable.
  redact: [12, 100],
} as const;
export type SizeKey = keyof typeof SIZE_LIMITS;

export function sizeKey(type: string): SizeKey | null {
  if (type === "text" || type === "step" || type === "marker" || type === "redact") return type;
  return ["arrow", "line", "rect", "pen"].includes(type) ? "stroke" : null;
}

/** The chosen language, unless it is no longer installed. */
export const textLanguage = (style: Style, languages: { tag: string }[]): string =>
  (languages.find((l) => l.tag === style.language) ?? languages[0])?.tag ?? "";

export const HEAD_LABELS: Record<ArrowHead, string> = {
  none: "– None",
  triangle: "▶ Triangle",
  barbed: "➤ Barbed",
  open: "❯ Open",
  circle: "● Circle",
  square: "■ Square",
  diamond: "◆ Diamond",
  bar: "┃ Bar",
};
