import { describe, expect, test } from "bun:test";
import {
  addObject,
  addStep,
  contentRect,
  createDoc,
  moveObject,
  placeImage,
  removeObject,
  reorder,
  setHighlighter,
  setSequenceStart,
  setStepNumber,
  startSequence,
  swapEnds,
  updateObject,
  viewRect,
} from "../src/core/doc";
import { cropRect, resizeBox, resizeMarker, snapAngle } from "../src/core/geometry";
import type { Doc } from "../src/core/types";
import { emptyWorkspace, imagesOf, isUnsaved, workspaceReducer } from "../src/core/workspace";

const base = createDoc("base", 400, 300);
const step = (doc: Doc, id: string) =>
  addStep(doc, {
    id,
    at: { x: 0, y: 0 },
    color: "#ff0000",
    size: 10,
    digits: 100,
    shape: "circle",
    look: "flat",
    ink: null,
  });
const numbers = (doc: Doc) =>
  Object.fromEntries(doc.objects.flatMap((o) => (o.type === "step" ? [[o.id, o.n]] : [])));
const three = ["a", "b", "c"].reduce(step, base);

describe("numbered steps", () => {
  test("count up in placement order", () => {
    expect(numbers(three)).toEqual({ a: 1, b: 2, c: 3 });
  });
  test("deleting closes the gap", () => {
    const doc = removeObject(three, "a");
    expect(numbers(doc)).toEqual({ b: 1, c: 2 });
    expect(numbers(step(doc, "d"))).toEqual({ b: 1, c: 2, d: 3 });
  });
  test("a step can get any number and later steps continue from it", () => {
    const doc = setStepNumber(step(base, "a"), "a", 5);
    expect(numbers(step(doc, "b"))).toEqual({ a: 5, b: 6 });
    expect(numbers(setStepNumber(three, "c", 1))).toEqual({ a: 1, b: 2, c: 1 });
    expect(numbers(setStepNumber(three, "a", -3))).toEqual({ a: 0, b: 2, c: 3 });
  });
  test("deleting keeps gaps and duplicates made on purpose", () => {
    const gap = setStepNumber(three, "c", 9);
    expect(numbers(removeObject(gap, "a"))).toEqual({ b: 1, c: 8 });
    const twice = setStepNumber(three, "b", 1);
    expect(numbers(removeObject(twice, "b"))).toEqual({ a: 1, c: 3 });
  });
  test("layer order does not affect numbers", () => {
    const doc = removeObject(reorder(three, "c", "back"), "a");
    expect(numbers(doc)).toEqual({ b: 1, c: 2 });
  });
  test("custom start and new sequence", () => {
    const doc = setSequenceStart(three, 0, 5);
    expect(numbers(doc)).toEqual({ a: 5, b: 6, c: 7 });
    const next = step(startSequence(doc), "d");
    expect(numbers(next)).toEqual({ a: 5, b: 6, c: 7, d: 1 });
    expect(numbers(removeObject(next, "a"))).toEqual({ b: 5, c: 6, d: 1 });
    expect(startSequence(base)).toBe(base);
  });
});

describe("layers and geometry", () => {
  const image = placeImage(base, "big", { width: 1600, height: 800 });

  test("large images are fitted, small ones keep their size", () => {
    expect(image.box).toEqual({ x: 40, y: 70, width: 320, height: 160 });
    expect(placeImage(base, "s", { width: 20, height: 10 }).box).toEqual({
      x: 190,
      y: 145,
      width: 20,
      height: 10,
    });
  });
  test("reordering", () => {
    const doc = addObject(three, image);
    const ids = (d: Doc) => d.objects.map((o) => o.id);
    expect(ids(reorder(doc, image.id, "back"))).toEqual([image.id, "a", "b", "c"]);
    expect(ids(reorder(doc, image.id, "backward"))).toEqual(["a", "b", image.id, "c"]);
    expect(reorder(doc, image.id, "forward")).toBe(doc);
  });
  test("resizing keeps the opposite corner and optionally the aspect ratio", () => {
    const box = { x: 10, y: 10, width: 100, height: 50 };
    expect(resizeBox(box, "se", { x: 210, y: 20 }, true)).toEqual({
      x: 10,
      y: 10,
      width: 200,
      height: 100,
    });
    expect(resizeBox(box, "nw", { x: 0, y: 40 }, false)).toEqual({
      x: 0,
      y: 40,
      width: 110,
      height: 20,
    });
  });
  test("resizing a marker keeps the opposite corner and a minimum size", () => {
    const box = { x: 80, y: 80, width: 40, height: 40 };
    expect(resizeMarker(box, "se", { x: 180, y: 150 })).toEqual({
      at: { x: 130, y: 130 },
      size: 50,
    });
    expect(resizeMarker(box, "nw", { x: 60, y: 60 })).toEqual({ at: { x: 90, y: 90 }, size: 30 });
    expect(resizeMarker(box, "se", { x: 81, y: 81 }).size).toBe(4);
  });
  test("dragging a corner across the anchor flips the box", () => {
    const box = { x: 100, y: 100, width: 50, height: 50 };
    expect(resizeBox(box, "se", { x: 80, y: 70 }, false)).toEqual({
      x: 80,
      y: 70,
      width: 20,
      height: 30,
    });
  });
  test("moving an arrow moves both endpoints", () => {
    const doc = addObject(base, {
      id: "x",
      type: "arrow",
      a: { x: 1, y: 2 },
      b: { x: 30, y: 40 },
      color: "#000000",
      size: 4,
      start: "circle",
      end: "triangle",
      headSize: 100,
    });
    expect(moveObject(doc, "x", 5, -2).objects[0]).toMatchObject({
      a: { x: 6, y: 0 },
      b: { x: 35, y: 38 },
    });
    expect(swapEnds(doc, "x").objects[0]).toMatchObject({
      a: { x: 1, y: 2 },
      start: "triangle",
      end: "circle",
    });
  });
  test("angle snapping", () => {
    const p = snapAngle({ x: 0, y: 0 }, { x: 100, y: 8 });
    expect(p.y).toBeCloseTo(0);
    expect(p.x).toBeCloseTo(Math.hypot(100, 8));
  });
  test("crop is whole pixels inside the picture", () => {
    const bounds = { x: 0, y: 0, width: 400, height: 300 };
    expect(cropRect({ x: -5.2, y: 10.4, width: 1000, height: 20.2 }, bounds)).toEqual({
      x: 0,
      y: 10,
      width: 400,
      height: 21,
    });
    expect(cropRect({ x: 500, y: 0, width: 10, height: 10 }, bounds)).toBeNull();
  });
});

describe("pictures that stick out", () => {
  const layer = placeImage(base, "big", { width: 200, height: 100 }, { x: 400.4, y: 0 });
  const doc = addObject(base, layer);

  test("a dropped image keeps its size and enlarges the picture", () => {
    expect(layer.box).toEqual({ x: 300, y: -50, width: 200, height: 100 });
    expect(viewRect(doc)).toEqual({ x: 0, y: -50, width: 500, height: 350 });
    expect(viewRect(removeObject(doc, layer.id))).toEqual(contentRect(base));
  });
  test("moving it back shrinks the picture again", () => {
    expect(viewRect(moveObject(doc, layer.id, -150.3, 60))).toEqual(contentRect(base));
    expect(viewRect(moveObject(doc, layer.id, -600, 0)).x).toBe(-300);
  });
  test("drawings enlarge the picture too, but not when they only touch the edge", () => {
    const line = (x: number) =>
      addObject(base, {
        id: "l",
        type: "line",
        a: { x: 50, y: 50 },
        b: { x, y: 50 },
        color: "#ff0000",
        size: 10,
      });
    expect(viewRect(line(395))).toEqual(contentRect(base));
    expect(viewRect(line(500))).toEqual({ x: 0, y: 0, width: 505, height: 300 });
    expect(viewRect(moveObject(line(395), "l", -100, 0)).x).toBe(-55);
  });
  test("a crop stays until an object is placed or moved outside it", () => {
    const cropped = { ...doc, crop: { x: 10, y: 10, width: 100, height: 100 } };
    expect(viewRect(cropped).width).toBe(100);
    expect(viewRect(updateObject(cropped, layer.id, (o) => ({ ...o }))).width).toBe(100);
    expect(viewRect(moveObject(cropped, layer.id, 1, 0))).toEqual({
      x: 10,
      y: -50,
      width: 491,
      height: 160,
    });
  });
});

test("a highlight can change between box and marker without moving", () => {
  const box = { x: 50, y: 60, width: 200, height: 30 };
  const doc = addObject(base, { id: "h", type: "highlight", box, color: "#ffe14d" });
  const marker = setHighlighter(doc, "h", "marker");
  expect(marker.objects[0]).toMatchObject({ type: "marker", size: 30, color: "#ffe14d" });
  const back = setHighlighter(marker, "h", "box").objects[0] as { box: typeof box };
  for (const key of ["x", "y", "width", "height"] as const) {
    expect(back.box[key]).toBeCloseTo(box[key], 5);
  }
});

describe("undo history", () => {
  const open = workspaceReducer(emptyWorkspace, { type: "open", id: "t", name: "t", doc: base });
  const commit = (state: typeof open, id: string, mergeKey?: string) =>
    workspaceReducer(state, { type: "commit", id: "t", change: (d) => step(d, id), mergeKey });

  test("undo and redo restore exact versions", () => {
    const two = commit(commit(open, "a"), "b");
    const undone = workspaceReducer(two, { type: "undo" });
    expect(numbers(undone.tabs[0]!.doc)).toEqual({ a: 1 });
    const redone = workspaceReducer(undone, { type: "redo" });
    expect(redone.tabs[0]!.doc).toBe(two.tabs[0]!.doc);
    expect(commit(undone, "c").tabs[0]!.future).toEqual([]);
  });
  test("merged commits are one step until settled", () => {
    let state = commit(commit(open, "a", "k"), "b", "k");
    expect(state.tabs[0]!.past).toHaveLength(1);
    state = commit(workspaceReducer(state, { type: "settle" }), "c", "k");
    expect(state.tabs[0]!.past).toHaveLength(2);
  });
  test("saved state follows undo", () => {
    const doc = open.tabs[0]!.doc;
    const saved = workspaceReducer(open, { type: "saved", id: "t", doc });
    expect(isUnsaved(saved.tabs[0]!)).toBe(false);
    const changed = commit(saved, "a");
    expect(isUnsaved(changed.tabs[0]!)).toBe(true);
    expect(isUnsaved(workspaceReducer(changed, { type: "undo" }).tabs[0]!)).toBe(false);
  });
  test("a capture that was saved automatically opens as saved, under its file name", () => {
    const path = "C:\\Pictures\\Snipix\\image7.png";
    const state = workspaceReducer(open, { type: "open", id: "c", name: "x", doc: base, path });
    const tab = state.tabs[1]!;
    expect([tab.name, tab.path, isUnsaved(tab)]).toEqual(["image7", path, false]);
  });
  test("a picture whose file was deleted is unsaved and does not reuse that file", () => {
    const path = "/p/image7.png";
    const opened = workspaceReducer(open, { type: "open", id: "c", name: "x", doc: base, path });
    const tab = workspaceReducer(opened, { type: "detach", id: "c" }).tabs[1]!;
    expect([tab.name, tab.path, isUnsaved(tab)]).toEqual(["image7", null, true]);
  });
  test("copying keeps the file, saving sets it", () => {
    const saved = workspaceReducer(open, {
      type: "saved",
      id: "t",
      doc: base,
      path: "/p/image2.png",
    });
    expect(saved.tabs[0]!.name).toBe("image2");
    const copied = workspaceReducer(saved, { type: "saved", id: "t", doc: base });
    expect(copied.tabs[0]!.path).toBe("/p/image2.png");
  });
  test("images used only by undone versions are kept", () => {
    const inserted = workspaceReducer(open, {
      type: "commit",
      id: "t",
      change: (d) => addObject(d, placeImage(d, "extra", { width: 5, height: 5 })),
    });
    const undone = workspaceReducer(inserted, { type: "undo" });
    expect([...imagesOf(undone.tabs[0]!)].sort()).toEqual(["base", "extra"]);
  });
  test("closing activates a neighbor", () => {
    const two = workspaceReducer(open, { type: "open", id: "u", name: "u", doc: base });
    expect(workspaceReducer(two, { type: "close", id: "u" }).activeId).toBe("t");
    expect(workspaceReducer(open, { type: "close", id: "t" }).activeId).toBeNull();
  });
});
