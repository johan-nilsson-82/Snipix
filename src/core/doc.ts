import { paintedBounds, shadowBounds } from "./bounds";
import { clamp, translate, unionRect } from "./geometry";
import type { Annotation, Doc, Highlighter, ImageObject, Point, Rect, StepObject } from "./types";

export type NewAnnotation = Annotation extends infer T
  ? T extends Annotation
    ? Omit<T, "id">
    : never
  : never;

export const newId = () => crypto.randomUUID();

export function createDoc(imageId: string, width: number, height: number): Doc {
  return { imageId, width, height, crop: null, objects: [], sequenceStarts: [1] };
}

/** Grows to show an object. A shadow alone is no reason to, but it comes along. */
function including(area: Rect, object: Annotation): Rect {
  const own = paintedBounds(object);
  const inside =
    own.x >= area.x &&
    own.y >= area.y &&
    own.x + own.width <= area.x + area.width &&
    own.y + own.height <= area.y + area.height;
  return inside ? area : unionRect(area, shadowBounds(object) ?? own);
}

/** The base image plus everything that sticks out of it. Hiding adds nothing to a picture. */
export function contentRect(doc: Doc): Rect {
  const base: Rect = { x: 0, y: 0, width: doc.width, height: doc.height };
  return doc.objects.reduce((area, o) => (o.type === "redact" ? area : including(area, o)), base);
}

/** The visible, exported area. Parts without any image are transparent. */
export const viewRect = (doc: Doc): Rect => doc.crop ?? contentRect(doc);

/** Whole pixels keep images sharp, and leave no half-hidden edges. */
function aligned(object: Annotation): Annotation {
  if (object.type !== "image" && object.type !== "redact") return object;
  const { x, y, width, height } = object.box;
  const box = {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
  return { ...object, box };
}

/** An existing crop grows to show an object that was just placed. */
const cropAround = (doc: Doc, object: Annotation) =>
  object.type === "redact" ? doc.crop : doc.crop && including(doc.crop, object);

export const findObject = (doc: Doc, id: string | null) => doc.objects.find((o) => o.id === id);

const isStep = (o: Annotation): o is StepObject => o.type === "step";

const numbersOf = (doc: Doc, sequence: number) =>
  doc.objects.filter(isStep).flatMap((s) => (s.sequence === sequence ? [s.n] : []));

const mapSteps = (doc: Doc, sequence: number, change: (n: number) => number): Doc => ({
  ...doc,
  objects: doc.objects.map((o) =>
    isStep(o) && o.sequence === sequence ? { ...o, n: change(o.n) } : o,
  ),
});

/** Lowest number of a sequence, or the one its first step will get. */
export function sequenceStart(doc: Doc, sequence: number): number {
  const numbers = numbersOf(doc, sequence);
  return numbers.length > 0 ? Math.min(...numbers) : (doc.sequenceStarts[sequence] ?? 1);
}

export function addObject(doc: Doc, object: Annotation): Doc {
  const placed = aligned(object);
  return { ...doc, crop: cropAround(doc, placed), objects: [...doc.objects, placed] };
}

/** The new step continues after the highest number of the current sequence. */
export function addStep(
  doc: Doc,
  step: Pick<StepObject, "id" | "at" | "color" | "size" | "digits" | "shape" | "look" | "ink">,
): Doc {
  const sequence = doc.sequenceStarts.length - 1;
  const numbers = numbersOf(doc, sequence);
  const n = numbers.length > 0 ? Math.max(...numbers) + 1 : sequenceStart(doc, sequence);
  return addObject(doc, { ...step, type: "step", sequence, n });
}

/** Only a change of place or size can enlarge the crop, not a new color. */
export function updateObject(
  doc: Doc,
  id: string,
  change: (object: Annotation) => Annotation,
): Doc {
  const before = findObject(doc, id);
  if (!before) return doc;
  const after = aligned(change(before));
  const [from, to] = [paintedBounds(before), paintedBounds(after)];
  const same =
    from.x === to.x && from.y === to.y && from.width === to.width && from.height === to.height;
  return {
    ...doc,
    crop: same ? doc.crop : cropAround(doc, after),
    objects: doc.objects.map((o) => (o === before ? after : o)),
  };
}

export const moveObject = (doc: Doc, id: string, dx: number, dy: number) =>
  updateObject(doc, id, (o) => translate(o, dx, dy));

/** Deleting a step closes the gap it leaves; other gaps were made on purpose. */
export function removeObject(doc: Doc, id: string): Doc {
  const removed = findObject(doc, id);
  if (!removed) return doc;
  const next = { ...doc, objects: doc.objects.filter((o) => o.id !== id) };
  if (!isStep(removed) || numbersOf(next, removed.sequence).includes(removed.n)) return next;
  return mapSteps(next, removed.sequence, (n) => (n > removed.n ? n - 1 : n));
}

export const MAX_STEP = 9999;
const stepNumber = (n: number) => clamp(Math.round(n), 0, MAX_STEP);

/** Give one step any number. Other steps keep theirs, so duplicates are allowed. */
export const setStepNumber = (doc: Doc, id: string, n: number): Doc =>
  updateObject(doc, id, (o) => (isStep(o) ? { ...o, n: stepNumber(n) } : o));

/** Shift a whole sequence so that it starts at another number. */
export function setSequenceStart(doc: Doc, sequence: number, start: number): Doc {
  const shift = stepNumber(start) - sequenceStart(doc, sequence);
  const sequenceStarts = doc.sequenceStarts.map((s, i) => (i === sequence ? stepNumber(start) : s));
  return mapSteps({ ...doc, sequenceStarts }, sequence, (n) => n + shift);
}

/** Later steps start again at 1; existing ones keep their numbers. */
export function startSequence(doc: Doc): Doc {
  const current = doc.sequenceStarts.length - 1;
  if (numbersOf(doc, current).length === 0) return doc;
  return { ...doc, sequenceStarts: [...doc.sequenceStarts, 1] };
}

/** Exchange the heads of an arrow; the arrow itself stays where it is. */
export const swapEnds = (doc: Doc, id: string): Doc =>
  updateObject(doc, id, (o) => (o.type === "arrow" ? { ...o, start: o.end, end: o.start } : o));

/** Turn a highlighted box into a marker stroke over the same area, or back. */
export const setHighlighter = (doc: Doc, id: string, highlighter: Highlighter): Doc =>
  updateObject(doc, id, (o) => {
    const { color } = o as { color: string };
    if (o.type === "marker" && highlighter === "box") {
      return { id, type: "highlight", color, box: paintedBounds(o) };
    }
    if (o.type === "highlight" && highlighter === "marker") {
      const { x, y, width, height } = o.box;
      const inset = Math.min(height * 0.22, width / 2);
      const middle = y + height / 2;
      const points = [
        { x: x + inset, y: middle },
        { x: x + width - inset, y: middle },
      ];
      return { id, type: "marker", color, size: height, points };
    }
    return o;
  });

export type Order = "front" | "forward" | "backward" | "back";

export function reorder(doc: Doc, id: string, order: Order): Doc {
  const from = doc.objects.findIndex((o) => o.id === id);
  if (from < 0) return doc;
  const last = doc.objects.length - 1;
  const to = { front: last, forward: from + 1, backward: from - 1, back: 0 }[order];
  if (to === from || to < 0 || to > last) return doc;
  const objects = [...doc.objects];
  objects.splice(to, 0, ...objects.splice(from, 1));
  return { ...doc, objects };
}

/**
 * A new image layer. Placed at a chosen point it keeps its own size and may
 * stick out; otherwise it is centered and shrunk if it would not fit.
 */
export function placeImage(
  doc: Doc,
  imageId: string,
  size: { width: number; height: number },
  center?: Point,
): ImageObject {
  const view = viewRect(doc);
  const scale = center
    ? 1
    : Math.min(1, (view.width * 0.8) / size.width, (view.height * 0.8) / size.height);
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  const at = center ?? { x: view.x + view.width / 2, y: view.y + view.height / 2 };
  return {
    id: newId(),
    type: "image",
    imageId,
    box: {
      x: Math.round(at.x - width / 2),
      y: Math.round(at.y - height / 2),
      width,
      height,
    },
  };
}
