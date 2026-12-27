import { clamp, translate } from "./geometry";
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

/** The visible, exported part of the base image. */
export const viewRect = (doc: Doc): Rect =>
  doc.crop ?? { x: 0, y: 0, width: doc.width, height: doc.height };

export const findObject = (doc: Doc, id: string | null) => doc.objects.find((o) => o.id === id);

const isStep = (o: Annotation): o is StepObject => o.type === "step";

/** Steps of a sequence in number order. */
const stepsOf = (doc: Doc, sequence: number) =>
  doc.objects
    .filter(isStep)
    .filter((s) => s.sequence === sequence)
    .sort((a, b) => a.n - b.n);

function numberSteps(doc: Doc, sequence: number, order: StepObject[]): Doc {
  const start = doc.sequenceStarts[sequence] ?? 1;
  const numbers = new Map(order.map((step, i) => [step.id, start + i]));
  return {
    ...doc,
    objects: doc.objects.map((o) => {
      const n = numbers.get(o.id);
      return isStep(o) && n !== undefined && n !== o.n ? { ...o, n } : o;
    }),
  };
}

export function addObject(doc: Doc, object: Annotation): Doc {
  return { ...doc, objects: [...doc.objects, object] };
}

/** The new step continues the current sequence: 1, 2, 3… */
export function addStep(
  doc: Doc,
  step: Pick<StepObject, "id" | "at" | "color" | "size" | "shape">,
): Doc {
  const sequence = doc.sequenceStarts.length - 1;
  const n = (doc.sequenceStarts[sequence] ?? 1) + stepsOf(doc, sequence).length;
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
  updateObject(doc, id, (o) => translate(o, dx, dy));

/** Deleting a step closes the gap, so its sequence stays contiguous. */
export function removeObject(doc: Doc, id: string): Doc {
  const removed = findObject(doc, id);
  if (!removed) return doc;
  const next = { ...doc, objects: doc.objects.filter((o) => o.id !== id) };
  return isStep(removed)
    ? numberSteps(next, removed.sequence, stepsOf(next, removed.sequence))
    : next;
}

/** Give a step another number; the other steps shift to make room. */
export function setStepNumber(doc: Doc, id: string, n: number): Doc {
  const step = findObject(doc, id);
  if (!step || !isStep(step)) return doc;
  const others = stepsOf(doc, step.sequence).filter((s) => s.id !== id);
  const start = doc.sequenceStarts[step.sequence] ?? 1;
  others.splice(clamp(Math.round(n) - start, 0, others.length), 0, step);
  return numberSteps(doc, step.sequence, others);
}

/** Change the first number of a sequence and renumber it. */
export function setSequenceStart(doc: Doc, sequence: number, start: number): Doc {
  const sequenceStarts = doc.sequenceStarts.map((s, i) =>
    i === sequence ? Math.max(0, Math.round(start)) : s,
  );
  return numberSteps({ ...doc, sequenceStarts }, sequence, stepsOf(doc, sequence));
}

/** Later steps start again at 1; existing ones keep their numbers. */
export function startSequence(doc: Doc): Doc {
  const current = doc.sequenceStarts.length - 1;
  if (stepsOf(doc, current).length === 0) return doc;
  return { ...doc, sequenceStarts: [...doc.sequenceStarts, 1] };
}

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

/** A new image layer at its own size, shrunk only if it would not fit. */
export function placeImage(
  doc: Doc,
  imageId: string,
  size: { width: number; height: number },
  center?: Point,
): ImageObject {
  const view = viewRect(doc);
  const scale = Math.min(1, (view.width * 0.8) / size.width, (view.height * 0.8) / size.height);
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
