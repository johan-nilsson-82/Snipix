import Konva from "konva";
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Circle, Group, Rect as KonvaRect, Layer, Shape, Stage } from "react-konva";
import { bubbleOf, LINE_HEIGHT, paintedBounds, textBox, textFont } from "../core/bounds";
import {
  addObject,
  addStep,
  contentRect,
  findObject,
  moveObject,
  newId,
  removeObject,
  updateObject,
  viewRect,
} from "../core/doc";
import {
  CORNERS,
  clamp,
  cornerPoint,
  cropRect,
  distance,
  rectFrom,
  resizeBox,
  resizeMarker,
  snapAngle,
  translate,
} from "../core/geometry";
import { type Context, drawBubble, drawObject, drawRedaction, SHADOW } from "../core/render";
import type { Annotation, Doc, Point, Rect, TextObject } from "../core/types";
import { createCanvas, images } from "../platform/images";
import { CAPTURE_DRAG } from "./Filmstrip";
import { ObjectMenu } from "./ObjectMenu";
import type { Style, Tool } from "./tools";

const MARGIN = 32;
const ACCENT = "#1597a5";
/** Handles of tiny objects are spread to this many screen pixels, so they stay usable. */
const MIN_FRAME = 36;
Konva.dragButtons = [0];

/** The usual sign for transparency; only shown in the editor, never exported. */
const [checkerboard, checks] = createCanvas(16, 16);
checks.fillStyle = "#ffffff";
checks.fillRect(0, 0, 16, 16);
checks.fillStyle = "#d9dddd";
checks.fillRect(0, 0, 8, 8);
checks.fillRect(8, 8, 8, 8);

interface View {
  /** Physical screen pixels per image pixel, so 1 is always pixel-exact. */
  zoom: number;
  x: number;
  y: number;
}

interface Props {
  doc: Doc;
  tool: Tool;
  style: Style;
  selectedId: string | null;
  lockAspect: boolean;
  onSelect: (id: string | null) => void;
  onCommit: (change: (doc: Doc) => Doc, mergeKey?: string) => void;
  onStyle: (style: Partial<Style>) => void;
  onDropCapture: (name: string, at: Point) => void;
  onReadText: (area: Rect) => void;
  onToolDone: () => void;
  onEditNumber: () => void;
}

export function Canvas(props: Props) {
  const { doc, tool, style, selectedId, lockAspect, onSelect, onCommit } = props;
  const { onStyle, onDropCapture, onReadText, onToolDone, onEditNumber } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  /** Object being drawn or reshaped; replaces the committed one until release. */
  const [draft, setDraft] = useState<Annotation | null>(null);
  /** Rectangle being drawn by the crop or text tool. */
  const [areaDraft, setAreaDraft] = useState<Rect | null>(null);
  const [editing, setEditing] = useState<TextObject | null>(null);
  const [menu, setMenu] = useState<{ id: string; at: Point } | null>(null);
  const [dropping, setDropping] = useState(false);
  /** Object being dragged. */
  const [movingId, setMovingId] = useState<string | null>(null);
  /** Follow size changes until the user zooms or pans. */
  const autoFit = useRef(true);
  const drawing = useRef<Point | null>(null);
  const pictureLayer = useRef<Konva.Layer>(null);

  const area = viewRect(doc);
  const scale = view.zoom / devicePixelRatio;

  // Same shadow as in a copied picture: it follows whatever the layer shows.
  useLayoutEffect(() => {
    const canvas = pictureLayer.current?.getNativeCanvasElement();
    if (!canvas) return;
    const [x, y, blur] = [SHADOW.x, SHADOW.y, SHADOW.blur].map((v) => `${v * scale}px`);
    canvas.style.filter = style.shadow ? `drop-shadow(${x} ${y} ${blur} ${SHADOW.color})` : "";
  }, [style.shadow, scale]);

  useLayoutEffect(() => {
    const element = hostRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setHost({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fit = useCallback(() => {
    if (!host.width) return;
    const ratio = devicePixelRatio;
    const zoom = Math.min(
      1,
      ((host.width - MARGIN * 2) * ratio) / area.width,
      ((host.height - MARGIN * 2) * ratio) / area.height,
    );
    autoFit.current = true;
    setView(centered(Math.max(0.02, zoom), area, host));
  }, [host, area.width, area.height]);
  useLayoutEffect(() => {
    if (autoFit.current) fit();
  }, [fit]);

  // When the picture grows to the left or top, keep what is on screen in place.
  const lastOrigin = useRef({ x: area.x, y: area.y });
  useLayoutEffect(() => {
    const dx = area.x - lastOrigin.current.x;
    const dy = area.y - lastOrigin.current.y;
    lastOrigin.current = { x: area.x, y: area.y };
    if (autoFit.current || (dx === 0 && dy === 0)) return;
    setView((v) => {
      const s = v.zoom / devicePixelRatio;
      return { ...v, x: v.x + dx * s, y: v.y + dy * s };
    });
  }, [area.x, area.y]);

  const zoomTo = useCallback(
    (zoom: number, at?: Point) => {
      const next = clamp(zoom, 0.02, 16);
      autoFit.current = false;
      setView((v) => {
        if (!at) return centered(next, area, host);
        const factor = next / v.zoom;
        return { zoom: next, x: at.x - (at.x - v.x) * factor, y: at.y - (at.y - v.y) * factor };
      });
    },
    [area.width, area.height, host],
  );

  useEffect(() => {
    const element = hostRef.current;
    if (!element) return;
    // React registers wheel listeners as passive, which cannot stop page zoom.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const box = element.getBoundingClientRect();
        const at = { x: e.clientX - box.left, y: e.clientY - box.top };
        zoomTo(view.zoom * Math.exp(-e.deltaY / 400), at);
      } else {
        autoFit.current = false;
        const [dx, dy] = e.shiftKey ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
        setView((v) => ({ ...v, x: v.x - dx, y: v.y - dy }));
      }
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [view.zoom, zoomTo]);

  const pan = (e: ReactPointerEvent) => {
    if (e.button !== 1) return;
    e.preventDefault();
    const start = { x: e.clientX - view.x, y: e.clientY - view.y };
    autoFit.current = false;
    const move = (m: PointerEvent) =>
      setView((v) => ({ ...v, x: m.clientX - start.x, y: m.clientY - start.y }));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const imagePoint = (stage: Konva.Stage): Point | null => {
    const p = stage.getPointerPosition();
    return p && { x: (p.x - view.x) / scale + area.x, y: (p.y - view.y) / scale + area.y };
  };

  const start = (e: Konva.KonvaEventObject<PointerEvent>) => {
    const at = e.target.getStage() && imagePoint(e.target.getStage() as Konva.Stage);
    if (e.evt.button !== 0 || !at) return;
    if (editing) return; // the text box commits itself when it loses focus
    if (tool === "select") {
      if (!e.target.id()) onSelect(null);
      return;
    }
    // An existing number is selected or moved instead of covered by a new one.
    const targetId = e.target.id();
    if (targetId.startsWith("handle-")) return;
    if (tool === "step" && findObject(doc, targetId)?.type === "step") return;
    const id = newId();
    const { color, stroke: size } = style;
    if (tool === "step") {
      onCommit((d) =>
        addStep(d, {
          id,
          at,
          color,
          size: style.step,
          digits: style.digits,
          shape: style.shape,
          look: style.stepLook,
          ink: style.ink,
        }),
      );
      onSelect(id);
      return;
    }
    if (tool === "text") {
      e.evt.preventDefault(); // keep the focus for the text box
      const top = { x: at.x, y: at.y - (style.text * LINE_HEIGHT) / 2 };
      const { font, bold, italic, underline, bubble, fill, outline } = style;
      const look = {
        color,
        size: style.text,
        font,
        bold,
        italic,
        underline,
        bubble,
        fill,
        outline,
      };
      setEditing({ id, type: "text", at: top, text: "", tail: null, ...look });
      return;
    }
    drawing.current = at;
    onSelect(null);
    const box = { ...at, width: 0, height: 0 };
    if (tool === "arrow")
      setDraft({
        id,
        type: "arrow",
        a: at,
        b: at,
        color,
        size,
        start: style.start,
        end: style.end,
        headSize: style.headSize,
      });
    if (tool === "line") setDraft({ id, type: "line", a: at, b: at, color, size });
    if (tool === "pen") setDraft({ id, type: "pen", points: [at], color, size });
    if (tool === "rect") setDraft({ id, type: "rect", box, color, size });
    if (tool === "highlight") {
      const color = style.highlight;
      if (style.highlighter === "box") setDraft({ id, type: "highlight", box, color });
      else setDraft({ id, type: "marker", points: [at], color, size: style.marker });
    }
    if (tool === "redact")
      setDraft({ id, type: "redact", box, look: style.look, size: style.redact });
    if (tool === "crop" || tool === "ocr") setAreaDraft(box);
  };

  const move = (e: Konva.KonvaEventObject<PointerEvent>) => {
    const from = drawing.current;
    const stage = e.target.getStage();
    const at = stage && imagePoint(stage);
    if (!from || !at) return;
    if (tool === "crop" || tool === "ocr") setAreaDraft(rectFrom(from, at));
    setDraft((d) => {
      if (!d) return d;
      if (d.type === "arrow" || d.type === "line") {
        return { ...d, b: e.evt.shiftKey ? snapAngle(from, at) : at };
      }
      if (d.type === "marker" && e.evt.shiftKey) {
        return { ...d, points: [from, snapAngle(from, at)] };
      }
      if (d.type === "pen" || d.type === "marker") return { ...d, points: [...d.points, at] };
      if (d.type === "rect" || d.type === "highlight" || d.type === "redact") {
        return { ...d, box: rectFrom(from, at) };
      }
      return d;
    });
  };

  const end = () => {
    if (!drawing.current) return;
    drawing.current = null;
    if (areaDraft) {
      const reading = tool === "ocr";
      const part = cropRect(areaDraft, reading ? viewRect(doc) : contentRect(doc));
      setAreaDraft(null);
      if (part && part.width > 2 && part.height > 2) {
        if (reading) onReadText(part);
        else {
          onCommit((d) => ({ ...d, crop: part }));
          onToolDone();
        }
      }
    }
    if (draft && isDrawn(draft, 3 / scale)) {
      onCommit((d) => addObject(d, draft));
      onSelect(draft.id);
    }
    setDraft(null);
  };

  const finishText = (text: string) => {
    if (!editing) return;
    const { id } = editing;
    const next = { ...editing, text: text.trimEnd() };
    const existing = findObject(doc, id);
    setEditing(null);
    if (!next.text) {
      if (existing) onCommit((d) => removeObject(d, id));
      return;
    }
    if (existing?.type === "text" && existing.text === next.text) return;
    onCommit((d) => (existing ? updateObject(d, id, () => next) : addObject(d, next)));
    onSelect(id);
  };

  const shown = doc.objects
    .map((o) => (draft?.id === o.id ? draft : o))
    .filter((o) => o.id !== editing?.id);
  if (draft && !findObject(doc, draft.id)) shown.push(draft);
  const shownDoc = { ...doc, objects: shown };
  const selected = shown.find((o) => o.id === selectedId);

  const reshape = (next: Annotation, done: boolean) => {
    setDraft(done ? null : next);
    // The next number gets the size that was just chosen.
    if (done && next.type === "step") onStyle({ step: next.size });
    if (done) onCommit((d) => updateObject(d, next.id, () => next));
  };

  const openMenu = (e: Konva.KonvaEventObject<PointerEvent>) => {
    e.evt.preventDefault();
    const at = e.target.getStage()?.getPointerPosition();
    const target = e.target.id();
    const id = target.startsWith("handle-") ? selectedId : target;
    if (!at || drawing.current || !findObject(doc, id)) return setMenu(null);
    onSelect(id);
    setMenu({ id: id as string, at });
  };
  const closeMenu = useCallback(() => setMenu(null), []);
  const menuObject = menu && findObject(doc, menu.id);

  const dropCapture = (e: React.DragEvent) => {
    setDropping(false);
    const name = e.dataTransfer.getData(CAPTURE_DRAG);
    const box = hostRef.current?.getBoundingClientRect();
    if (!name || !box) return;
    e.preventDefault();
    e.stopPropagation();
    const x = (e.clientX - box.left - view.x) / scale + area.x;
    const y = (e.clientY - box.top - view.y) / scale + area.y;
    onDropCapture(name, { x, y });
  };

  // Aligned to device pixels, so 100% zoom shows the image unfiltered.
  const snap = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio;
  const origin = { x: snap(view.x), y: snap(view.y) };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drop target; Insert image offers the same by keyboard
    <div
      ref={hostRef}
      className={`canvas ${tool === "select" ? "" : "drawing"} ${dropping ? "dropping" : ""}`}
      onPointerDown={pan}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(CAPTURE_DRAG)) setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={dropCapture}
    >
      <Stage
        width={host.width}
        height={host.height}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onContextMenu={openMenu}
      >
        <Layer listening={false}>
          <KonvaRect
            x={origin.x}
            y={origin.y}
            width={area.width * scale}
            height={area.height * scale}
            fillPatternImage={checkerboard as unknown as HTMLImageElement}
          />
        </Layer>
        <Layer ref={pictureLayer}>
          <Group
            x={origin.x - area.x * scale}
            y={origin.y - area.y * scale}
            scaleX={scale}
            scaleY={scale}
          >
            <Group clip={area}>
              <Shape
                listening={false}
                sceneFunc={(context) => {
                  const ctx = native(context);
                  const base = images.get(doc.imageId);
                  ctx.imageSmoothingEnabled = view.zoom < 1;
                  ctx.imageSmoothingQuality = "high";
                  if (base) ctx.drawImage(base, 0, 0);
                }}
              />
            </Group>
            {editing && (
              <Shape
                listening={false}
                sceneFunc={(context) => drawBubble(native(context), editing)}
              />
            )}
            {shown.map((object) => (
              // What is being drawn or moved may leave the picture, which then grows.
              <Group
                key={object.id}
                clip={object.id === draft?.id || object.id === movingId ? undefined : area}
              >
                <AnnotationShape
                  object={object}
                  doc={shownDoc}
                  interactive={tool === "select" || (tool === "step" && object.type === "step")}
                  scale={scale}
                  onSelect={() => onSelect(object.id)}
                  onMoveStart={() => setMovingId(object.id)}
                  onMove={(dx, dy) => {
                    setMovingId(null);
                    onCommit((d) => moveObject(d, object.id, dx, dy));
                  }}
                  onEdit={() => {
                    if (object.type === "text") setEditing(object);
                    if (object.type === "step") onEditNumber();
                  }}
                />
              </Group>
            ))}
          </Group>
        </Layer>
        <Layer>
          <Group x={origin.x - area.x * scale} y={origin.y - area.y * scale}>
            {selected && !drawing.current && !editing && !movingId && (
              <Handles
                object={selected}
                scale={scale}
                keepAspect={selected.type === "image" && lockAspect}
                onChange={reshape}
              />
            )}
            {areaDraft && (
              <KonvaRect
                {...scaled(areaDraft, scale)}
                stroke={ACCENT}
                strokeWidth={2}
                dash={[6, 4]}
                listening={false}
              />
            )}
          </Group>
        </Layer>
      </Stage>
      {menu && menuObject && !editing && (
        <ObjectMenu
          key={menu.id}
          object={menuObject}
          at={menu.at}
          onCommit={onCommit}
          onEditText={() => menuObject.type === "text" && setEditing(menuObject)}
          onDeleted={() => onSelect(null)}
          onClose={closeMenu}
        />
      )}
      {editing && (
        <TextEditor
          object={editing}
          scale={scale}
          left={origin.x + (editing.at.x - area.x) * scale}
          top={origin.y + (editing.at.y - area.y) * scale}
          onChange={(text) => setEditing({ ...editing, text })}
          onDone={finishText}
        />
      )}
      <div className="zoom">
        <button type="button" onClick={() => zoomTo(view.zoom / 1.25)} aria-label="Zoom out">
          −
        </button>
        <button type="button" onClick={() => zoomTo(1)} title="Actual pixels">
          {Math.round(view.zoom * 100)}%
        </button>
        <button type="button" onClick={() => zoomTo(view.zoom * 1.25)} aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={fit}>
          Fit
        </button>
        <span className="numbers">
          {area.width} × {area.height} px
        </span>
      </div>
    </div>
  );
}

const native = (context: Konva.Context) => context._context as Context;

const scaled = (r: Rect, by: number): Rect => ({
  x: r.x * by,
  y: r.y * by,
  width: r.width * by,
  height: r.height * by,
});

function centered(zoom: number, area: Rect, host: { width: number; height: number }): View {
  const scale = zoom / devicePixelRatio;
  return {
    zoom,
    x: (host.width - area.width * scale) / 2,
    y: (host.height - area.height * scale) / 2,
  };
}

function isDrawn(object: Annotation, minimum: number): boolean {
  if (object.type === "arrow" || object.type === "line") {
    return distance(object.a, object.b) >= minimum;
  }
  if (object.type === "rect" || object.type === "highlight" || object.type === "redact") {
    return object.box.width >= minimum && object.box.height >= minimum;
  }
  return true;
}

function boundsOf(object: Annotation): Rect | null {
  switch (object.type) {
    case "text":
      return bubbleOf(object)?.body ?? textBox(object);
    case "step":
      return {
        x: object.at.x - object.size,
        y: object.at.y - object.size,
        width: object.size * 2,
        height: object.size * 2,
      };
    case "pen": {
      const xs = object.points.map((p) => p.x);
      const ys = object.points.map((p) => p.y);
      return rectFrom(
        { x: Math.min(...xs), y: Math.min(...ys) },
        { x: Math.max(...xs), y: Math.max(...ys) },
      );
    }
    case "marker":
      return paintedBounds(object);
    case "rect":
    case "highlight":
    case "redact":
    case "image":
      return object.box;
    default:
      return null;
  }
}

function AnnotationShape(props: {
  object: Annotation;
  doc: Doc;
  interactive: boolean;
  scale: number;
  onSelect: () => void;
  onMoveStart: () => void;
  onMove: (dx: number, dy: number) => void;
  onEdit: () => void;
}) {
  const { object, doc, interactive, scale, onSelect, onMoveStart, onMove, onEdit } = props;
  return (
    <Shape
      id={object.id}
      draggable={interactive}
      stroke="#000"
      fill="#000"
      // At least 14 screen pixels wide, so thin strokes are easy to grab.
      hitStrokeWidth={Math.max("size" in object ? object.size : 0, 14 / scale)}
      sceneFunc={(context, shape) => {
        const ctx = native(context);
        if (object.type !== "redact") return drawObject(ctx, object, images);
        // While it is dragged it has to hide what is under it now.
        const { x, y } = shape.position();
        ctx.save();
        ctx.translate(-x, -y);
        drawRedaction(ctx, x || y ? translate(object, x, y) : object, doc, images);
        ctx.restore();
      }}
      hitFunc={(context, shape) => {
        context.beginPath();
        const box = boundsOf(object);
        if (object.type === "arrow" || object.type === "line") {
          context.moveTo(object.a.x, object.a.y);
          context.lineTo(object.b.x, object.b.y);
          context.strokeShape(shape);
        } else if (object.type === "text" && object.bubble !== "none") {
          for (const p of bubbleOf(object)?.outline ?? []) context.lineTo(p.x, p.y);
          context.closePath();
          context.fillShape(shape);
        } else if (object.type === "pen" || object.type === "marker") {
          for (const p of object.points) context.lineTo(p.x, p.y);
          context.strokeShape(shape);
        } else if (box) {
          context.rect(box.x, box.y, box.width, box.height);
          // Only the outline of a box catches clicks; what is inside stays reachable.
          if (object.type === "rect") context.strokeShape(shape);
          else context.fillShape(shape);
        }
      }}
      onPointerDown={(e) => interactive && e.evt.button === 0 && onSelect()}
      onDblClick={() => interactive && onEdit()}
      onDragStart={() => {
        onSelect();
        onMoveStart();
      }}
      onDragEnd={(e) => {
        const { x, y } = e.target.position();
        // The offset moves into the object itself.
        e.target.position({ x: 0, y: 0 });
        onMove(x, y);
      }}
      onMouseEnter={(e) => interactive && setCursor(e, "move")}
      onMouseLeave={(e) => setCursor(e, "")}
    />
  );
}

function setCursor(e: Konva.KonvaEventObject<MouseEvent>, cursor: string) {
  const container = e.target.getStage()?.container();
  if (container) container.style.cursor = cursor;
}

function Handles(props: {
  object: Annotation;
  scale: number;
  keepAspect: boolean;
  onChange: (object: Annotation, done: boolean) => void;
}) {
  const { object, scale, keepAspect, onChange } = props;
  const latest = useRef<Annotation | null>(null);

  const handle = (
    key: string,
    at: Point,
    cursor: string,
    reshape: (to: Point, shift: boolean) => Annotation,
  ) => {
    const update = (e: Konva.KonvaEventObject<DragEvent>) => {
      const to = { x: e.target.x() / scale, y: e.target.y() / scale };
      latest.current = reshape(to, e.evt.shiftKey);
      onChange(latest.current, false);
    };
    // Keep what was shown last: by now the handle sits on the redrawn corner,
    // which is no longer where the pointer is.
    const finish = () => {
      if (latest.current) onChange(latest.current, true);
      latest.current = null;
    };
    return (
      <Circle
        key={key}
        id={`handle-${key}`}
        x={at.x * scale}
        y={at.y * scale}
        radius={6}
        fill="#fff"
        stroke={ACCENT}
        strokeWidth={2}
        hitStrokeWidth={14}
        draggable
        onPointerDown={(e) => {
          e.cancelBubble = true;
        }}
        onDragMove={update}
        onDragEnd={finish}
        onMouseEnter={(e) => setCursor(e, cursor)}
        onMouseLeave={(e) => setCursor(e, "")}
      />
    );
  };

  if (object.type === "arrow" || object.type === "line") {
    return (["a", "b"] as const).map((end) =>
      handle(end, object[end], "crosshair", (to, shift) => {
        const fixed = object[end === "a" ? "b" : "a"];
        return { ...object, [end]: shift ? snapAngle(fixed, to) : to };
      }),
    );
  }

  const box = boundsOf(object);
  if (!box) return null;
  const outline = (
    <KonvaRect {...scaled(box, scale)} stroke={ACCENT} strokeWidth={1} listening={false} />
  );
  if (object.type === "text") {
    const tail = bubbleOf(object)?.tail;
    return (
      <>
        {outline}
        {tail && handle("tail", tail, "crosshair", (to) => ({ ...object, tail: to }))}
      </>
    );
  }
  if (!("box" in object) && object.type !== "step") return outline;
  const frame = spread(box, scale);
  return (
    <>
      {outline}
      <CornerHandles box={box}>
        {(corner, startBox) =>
          handle(
            corner,
            cornerPoint(frame, corner),
            corner === "nw" || corner === "se" ? "nwse-resize" : "nesw-resize",
            (pointer, shift) => {
              const start = startBox();
              const grabbed = cornerPoint(spread(start, scale), corner);
              const real = cornerPoint(start, corner);
              const to = { x: pointer.x + real.x - grabbed.x, y: pointer.y + real.y - grabbed.y };
              return object.type === "step"
                ? { ...object, ...resizeMarker(start, corner, to) }
                : { ...object, box: resizeBox(start, corner, to, keepAspect !== shift) };
            },
          )
        }
      </CornerHandles>
    </>
  );
}

/** Grow a box around its center until its handles are far enough apart to use. */
function spread(box: Rect, scale: number): Rect {
  const x = Math.max(0, MIN_FRAME / scale - box.width) / 2;
  const y = Math.max(0, MIN_FRAME / scale - box.height) / 2;
  return { x: box.x - x, y: box.y - y, width: box.width + 2 * x, height: box.height + 2 * y };
}

/**
 * Remembers the box from before the drag. Resizing always starts from it, so
 * rounding and flipping do not add up while the pointer moves.
 */
function CornerHandles(props: {
  box: Rect;
  children: (corner: (typeof CORNERS)[number], startBox: () => Rect) => React.ReactNode;
}) {
  const start = useRef<Rect | null>(null);
  return (
    <Group
      onDragStart={() => {
        start.current = props.box;
      }}
      onDragEnd={() => {
        start.current = null;
      }}
    >
      {CORNERS.map((corner) => props.children(corner, () => start.current ?? props.box))}
    </Group>
  );
}

function TextEditor(props: {
  object: TextObject;
  scale: number;
  left: number;
  top: number;
  onChange: (text: string) => void;
  onDone: (text: string) => void;
}) {
  const { object, scale, left, top, onChange, onDone } = props;
  const { text } = object;
  const box = textBox(object);
  // Room for the next letter, so the text does not scroll while typing.
  const room = object.size * scale;
  const centered = object.bubble === "cartoon";
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <textarea
      ref={ref}
      className="text-editor"
      aria-label="Annotation text"
      value={text}
      spellCheck={false}
      style={{
        left: centered ? left - room / 2 : left,
        top,
        width: box.width * scale + room,
        textAlign: centered ? "center" : "left",
        height: box.height * scale + 4,
        color: object.color,
        font: textFont(object.size * scale, object),
        textDecoration: object.underline ? "underline" : "none",
        lineHeight: LINE_HEIGHT,
      }}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => onDone(text)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
          e.currentTarget.blur();
        }
      }}
    />
  );
}
