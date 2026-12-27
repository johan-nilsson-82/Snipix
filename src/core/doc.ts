import { clamp, translate, unionRect } from "./geometry";
import type { Annotation, Doc, ImageObject, Point, Rect, StepObject } from "./types";

export type NewAnnotation = Annotation extends infer T
  ? T extends Annotation
    ? Omit<T, "id">
    : never
  : never;

export const newId = () => crypto.randomUUID();

export function createDoc(imageId: string, width: number, height: number): Doc {
  return { imageId, width, height, crop: null, objects: [], sequenceStarts: [1] };
}

/** The base image plus every inserted image that sticks out of it. */
export function contentRect(doc: Doc): Rect {
  let area: Rect = { x: 0, y: 0, width: doc.width, height: doc.height };
  for (const o of doc.objects) if (o.type === "image") area = unionRect(area, o.box);
  return area;
}

/** The visible, exported area. Parts without any image are transparent. */
export const viewRect = (doc: Doc): Rect => doc.crop ?? contentRect(doc);

/**
 * Call after placing or changing an object. Images are aligned to whole pixels,
 * which keeps them sharp, and an existing crop grows to show all of them.
 */
export function settleObject(doc: Doc, id: string): Doc {
  const object = findObject(doc, id);
  if (object?.type !== "image") return doc;
  const box = {
    x: Math.round(object.box.x),
    y: Math.round(object.box.y),
    width: Math.max(1, Math.round(object.box.width)),
    height: Math.max(1, Math.round(object.box.height)),
  };
  const crop = doc.crop && unionRect(doc.crop, box);
  return updateObject({ ...doc, crop }, id, () => ({ ...object, box }));
}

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
  return { ...doc, objects: [...doc.objects, object] };
}

/** The new step continues after the highest number of the current sequence. */
export function addStep(
  doc: Doc,
  step: Pick<StepObject, "id" | "at" | "color" | "size" | "digits" | "shape">,
): Doc {
  const sequence = doc.sequenceStarts.length - 1;
  const numbers = numbersOf(doc, sequence);
  const n = numbers.length > 0 ? Math.max(...numbers) + 1 : sequenceStart(doc, sequence);
  return addObject(doc, { ...step, type: "step", sequence, n });
}

export function updateObject(
  doc: Doc,
  id: string,
  change: (object: Annotation) => Annotation,
): Doc {
  return { ...doc, objects: doc.objects.map((o) => (o.id === id ? change(o) : o)) };
}

export const moveObject = (doc: Doc, id: string, dx: number, dy: number) =>
  settleObject(
    updateObject(doc, id, (o) => translate(o, dx, dy)),
    id,
  );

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
