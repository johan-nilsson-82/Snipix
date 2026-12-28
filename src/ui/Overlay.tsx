import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { CORNERS, type Corner, clamp, cornerPoint } from "../core/geometry";
import {
  firstBox,
  firstPixel,
  lastPixel,
  movePoint,
  moveRect,
  moveShapedEdges,
  placeBeside,
  type Ratio,
  reshape,
  type Size,
  shapedSpan,
  spanRect,
  stepTarget,
  targetAt,
  toPixel,
} from "../core/selection";
import type { Point, Rect } from "../core/types";
import { api, errorMessage, on, overlayApi, type Source } from "../platform/api";
import { paint } from "../platform/images";

type Drag =
  { kind: "span"; anchor: Point; pointer: boolean } | { kind: "move"; from: Point; rect: Rect };

const LOUPE = 176;
const ZOOMS = [4, 6, 8, 12, 16, 24];
/** Smaller drags, in pixels, are taken as an accidental click. */
const MIN_DRAG = 4;
/** Milliseconds between looking up what is under a resting pointer. */
const REFRESH = 300;
const ZOOM_KEY = "loupe-zoom";
const SHAPE_KEY = "same-area-shape";
const SHAPES: Record<string, { ratio: Ratio; title: string }> = {
  PowerPoint: { ratio: 16 / 9, title: "Shape of a PowerPoint slide (16:9)" },
  "4:3": { ratio: 4 / 3, title: "Shape of an older PowerPoint slide" },
  Free: { ratio: null, title: "Any shape" },
};
const DEFAULT_SHAPE = "PowerPoint";
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * Selection on a frozen frame of one display. All state is in physical pixels
 * of that frame; CSS units are only used for placement on screen.
 */
export function Overlay({ label }: { label: string }) {
  const frameRef = useRef<HTMLCanvasElement>(null);
  const [frame, setFrame] = useState<Size | null>(null);
  const [cursor, setCursor] = useState<Point>({ x: 0, y: 0 });
  const [rect, showRect] = useState<Rect | null>(null);
  // Also kept in a ref: on release the last move may not be rendered yet.
  const latestRect = useRef<Rect | null>(null);
  const setRect = useCallback((next: Rect | null) => {
    latestRect.current = next;
    showRect(next);
  }, []);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [active, setActive] = useState(false);
  /** The window under the pointer and its nested parts, from large to small. */
  const [targets, setTargets] = useState<Rect[]>([]);
  const [source, setSource] = useState<Source | null>(null);
  /** Steps up from the smallest part; the mouse wheel changes it. */
  const [up, setUp] = useState(0);
  const target = targetAt(targets, up);
  const [error, setError] = useState("");
  const [adjust, setAdjust] = useState(false);
  const [video, setVideo] = useState(false);
  /** A box that stays where it was the last time, instead of a new selection. */
  const [same, setSame] = useState(false);
  const [shape, setShape] = useState(() => {
    const stored = localStorage.getItem(SHAPE_KEY) ?? "";
    return stored in SHAPES ? stored : DEFAULT_SHAPE;
  });
  const ratio = same ? (SHAPES[shape]?.ratio ?? null) : null;
  /** What to go back to when a click outside the box was not a drag. */
  const beforeDrag = useRef<Rect | null>(null);
  const [zoom, setZoom] = useState(() => Number(localStorage.getItem(ZOOM_KEY)) || 8);

  useEffect(() => {
    let live = true;
    Promise.all([overlayApi.frame(), api.settings(), overlayApi.mode(), overlayApi.lastArea()])
      .then(([pixels, settings, mode, last]) => {
        if (!live || !frameRef.current) return;
        setAdjust(settings.adjustSelection || mode === "same");
        setSame(mode === "same");
        setVideo(mode === "video");
        paint(frameRef.current, pixels);
        const size = { width: pixels.width, height: pixels.height };
        setFrame(size);
        if (last.here) {
          const stored = SHAPES[localStorage.getItem(SHAPE_KEY) ?? DEFAULT_SHAPE];
          setRect(last.area ?? firstBox(stored?.ratio ?? null, size));
        }
        setCursor({ x: pixels.width >> 1, y: pixels.height >> 1 });
        void overlayApi.ready();
      })
      .catch(() => overlayApi.cancel());
    return () => {
      live = false;
    };
  }, [setRect]);

  useEffect(
    () =>
      on<string>("overlay-claimed", (owner) => {
        if (owner === label) return;
        setRect(null);
        setDrag(null);
        setTargets([]);
        setActive(false);
      }),
    [label, setRect],
  );

  /** When the keyboard was last asked for; the system can refuse it. */
  const asked = useRef(0);
  const activate = () => {
    if (active) {
      if (!document.hasFocus() && Date.now() - asked.current > REFRESH) {
        asked.current = Date.now();
        void overlayApi.focus();
      }
      return;
    }
    asked.current = Date.now();
    setActive(true);
    void overlayApi.focus();
    // The box stays on its display until another one is drawn elsewhere.
    if (!same) void overlayApi.claim(label);
  };

  const finish = useCallback((area: Rect | null) => {
    if (area) overlayApi.finish(area).catch((e) => setError(errorMessage(e)));
  }, []);

  // One question at a time; afterwards only the newest position still matters.
  const asking = useRef(false);
  const wanted = useRef<Point | null>(null);
  const idle = active && !rect && !drag && !same;
  useEffect(() => {
    wanted.current = null;
    if (!idle) return;
    const ask = async () => {
      wanted.current = cursor;
      if (asking.current) return;
      asking.current = true;
      while (wanted.current) {
        const at: Point = wanted.current;
        const found = await overlayApi.targets(at).catch(() => null);
        if (wanted.current) {
          setTargets(found?.rects ?? []);
          setSource(found?.source ?? null);
        }
        if (wanted.current === at) wanted.current = null;
      }
      asking.current = false;
    };
    void ask();
    // Browsers only start describing a page once asked, so ask again.
    const timer = setInterval(ask, REFRESH);
    return () => clearInterval(timer);
  }, [idle, cursor]);

  /** A click takes what is highlighted, or looks it up if that is not known yet. */
  const pickTarget = async (at: Point) => {
    const inside = (r: Rect) =>
      at.x >= r.x && at.y >= r.y && at.x < r.x + r.width && at.y < r.y + r.height;
    const area =
      target && inside(target)
        ? target
        : targetAt((await overlayApi.targets(at).catch(() => null))?.rects ?? [], up);
    if (adjust) setRect(area);
    else finish(area);
  };

  const changeZoom = useCallback((direction: number) => {
    setZoom((current) => {
      const index = ZOOMS.findIndex((z) => z >= current);
      const next = ZOOMS[clamp(index + direction, 0, ZOOMS.length - 1)] ?? 8;
      localStorage.setItem(ZOOM_KEY, String(next));
      return next;
    });
  }, []);

  useEffect(() => {
    if (!frame) return;
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      const arrow = ARROWS[e.key];
      if (arrow) {
        const [dx, dy] = arrow.map((d) => d * (ctrl ? 10 : 1)) as [number, number];
        if (rect && !drag) {
          const next = e.shiftKey
            ? moveShapedEdges(rect, "end", dx, dy, ratio, frame)
            : e.altKey
              ? moveShapedEdges(rect, "start", dx, dy, ratio, frame)
              : moveRect(rect, dx, dy, frame);
          setRect(next);
          setCursor(e.shiftKey ? lastPixel(next) : firstPixel(next));
        } else {
          const next = movePoint(cursor, dx, dy, frame);
          setCursor(next);
          if (drag?.kind === "span") setRect(spanRect(drag.anchor, next));
        }
      } else if (e.key === "Escape") {
        void overlayApi.cancel();
      } else if (e.key === "Enter") {
        if (drag && adjust) setDrag(null);
        else finish(rect ?? target);
      } else if (e.key === "PageUp" || e.key === "PageDown") {
        setUp((u) => stepTarget(targets, u, e.key === "PageUp" ? 1 : -1));
      } else if (e.key === " " && !drag && !same) {
        setDrag({ kind: "span", anchor: cursor, pointer: false });
        setRect(spanRect(cursor, cursor));
      } else if (["+", "=", "-"].includes(e.key)) {
        changeZoom(e.key === "-" ? -1 : 1);
      } else if (ctrl && e.key.toLowerCase() === "a") {
        setDrag(null);
        const all = reshape({ x: 0, y: 0, ...frame }, ratio, frame);
        setRect(all);
        if (!adjust) finish(all);
      } else if (ctrl && ["c", "s"].includes(e.key.toLowerCase())) {
        finish(rect);
      } else {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    frame,
    cursor,
    rect,
    drag,
    adjust,
    same,
    ratio,
    target,
    targets,
    setRect,
    finish,
    changeZoom,
  ]);

  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const pixelAt = (e: PointerEvent) =>
    toPixel({ x: e.clientX, y: e.clientY }, viewport, frame ?? viewport);

  const onPointerDown = (e: PointerEvent) => {
    if (!frame) return;
    if (e.button === 2) return void overlayApi.cancel();
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    activate();
    const at = pixelAt(e);
    const corner = (e.target as HTMLElement).dataset.corner as Corner | undefined;
    setCursor(at);
    beforeDrag.current = rect;
    if (corner && rect) {
      const last = lastPixel(rect);
      const anchor = {
        x: corner.endsWith("w") ? last.x : rect.x,
        y: corner.startsWith("n") ? last.y : rect.y,
      };
      setDrag({ kind: "span", anchor, pointer: true });
    } else if ((e.target as HTMLElement).dataset.move !== undefined && rect) {
      setDrag({ kind: "move", from: at, rect });
    } else {
      setDrag({ kind: "span", anchor: at, pointer: true });
      setRect(null);
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!frame) return;
    activate();
    const at = pixelAt(e);
    // Ignore the synthetic move after a keyboard nudge under a resting mouse.
    if (active && e.movementX === 0 && e.movementY === 0) return;
    if (rect && !drag) return;
    setCursor(at);
    if (drag?.kind === "span") setRect(shapedSpan(drag.anchor, at, ratio, frame));
    if (drag?.kind === "move") {
      setRect(moveRect(drag.rect, at.x - drag.from.x, at.y - drag.from.y, frame));
    }
  };

  const onPointerUp = () => {
    if (drag?.kind === "span" && !drag.pointer) return;
    if (!drag) return;
    const area = latestRect.current;
    const isClick = !area || (area.width < MIN_DRAG && area.height < MIN_DRAG);
    setRect(isClick ? null : area);
    setDrag(null);
    if (same) {
      if (isClick) setRect(beforeDrag.current);
      else void overlayApi.claim(label);
      return;
    }
    if (isClick) void pickTarget(cursor);
    else if (!adjust) finish(area);
  };

  const css = frame ? viewport.width / frame.width : 1;
  const box = rect && {
    x: rect.x * css,
    y: rect.y * css,
    width: rect.width * css,
    height: rect.height * css,
  };
  const program = rect || !target ? null : source;
  const loupeSize = { width: LOUPE, height: LOUPE + 48 + (program ? 76 : 0) };
  const pointer = { x: (cursor.x + 0.5) * css, y: (cursor.y + 0.5) * css };
  const showLoupe = frame && active && (!same || drag?.kind === "span");

  return (
    <div
      className="overlay"
      role="application"
      aria-label="Select a region"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onWheel={(e) => {
        const direction = e.deltaY < 0 ? 1 : -1;
        if (e.ctrlKey || rect || !target) changeZoom(direction);
        else setUp((u) => stepTarget(targets, u, direction));
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={frameRef} className="overlay-frame" />
      {box ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: Enter does the same as a double click
        <div
          className="selection"
          data-move=""
          onDoubleClick={() => finish(rect)}
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
        >
          {!drag &&
            CORNERS.map((corner) => {
              const at = cornerPoint({ x: 0, y: 0, width: box.width, height: box.height }, corner);
              return (
                <span
                  key={corner}
                  data-corner={corner}
                  className={`handle ${corner}`}
                  style={{ left: at.x, top: at.y }}
                />
              );
            })}
        </div>
      ) : target ? (
        <div
          className="target"
          style={{
            left: target.x * css,
            top: target.y * css,
            width: target.width * css,
            height: target.height * css,
          }}
        >
          <span className="numbers">
            {target.width} × {target.height}
          </span>
        </div>
      ) : (
        <div className="overlay-dim" />
      )}
      {showLoupe && !rect && (
        <>
          <div className="guide" style={{ left: pointer.x, top: 0, width: 1, height: "100%" }} />
          <div className="guide" style={{ left: 0, top: pointer.y, width: "100%", height: 1 }} />
        </>
      )}
      {showLoupe && frameRef.current && (
        <Loupe
          frame={frameRef.current}
          at={cursor}
          rect={rect}
          zoom={zoom}
          source={program}
          position={placeBeside(pointer, loupeSize, viewport)}
        />
      )}
      {adjust && box && rect && !drag && (
        <OverlayActions
          box={box}
          viewport={viewport}
          rect={rect}
          video={video}
          onFinish={() => finish(rect)}
          shape={same ? shape : undefined}
          onShape={(next) => {
            localStorage.setItem(SHAPE_KEY, next);
            setShape(next);
            if (frame) setRect(reshape(rect, SHAPES[next]?.ratio ?? null, frame));
          }}
        />
      )}
      {same && !drag && (
        <p className="overlay-help overlay-help-top">
          {rect
            ? "Drag the box to move it, or a corner to resize it. Enter copies and saves, Esc cancels."
            : "Drag here to move the box to this display."}
        </p>
      )}
      {active && !rect && !same && (
        <p className="overlay-help">
          {video && "Choose what to record. "}
          {target
            ? "Click to take the marked part. Scroll up for a larger part or the whole window. "
            : ""}
          Drag to select any area. Ctrl+A takes the whole display, Esc cancels.
        </p>
      )}
      {error && <p className="overlay-help overlay-error">{error}</p>}
    </div>
  );
}

function OverlayActions(props: {
  box: Rect;
  viewport: Size;
  rect: Rect;
  video: boolean;
  /** Set if the shape can be chosen. */
  shape?: string;
  onShape: (shape: string) => void;
  onFinish: () => void;
}) {
  const { box, viewport, rect, video, shape, onFinish } = props;
  const width = shape ? 410 : 220;
  const below = box.y + box.height + 10;
  const top = below + 44 <= viewport.height ? below : Math.max(8, box.y + box.height - 54);
  const left = clamp(box.x + box.width - width, 8, viewport.width - width - 8);
  return (
    <div
      className="overlay-actions"
      style={{ left, top, width }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
    >
      <span className="numbers">
        {rect.width} × {rect.height}
      </span>
      {shape && (
        <span className="shapes">
          {Object.entries(SHAPES).map(([name, { title }]) => (
            <button
              key={name}
              type="button"
              title={title}
              aria-pressed={name === shape}
              onClick={() => props.onShape(name)}
            >
              {name}
            </button>
          ))}
        </span>
      )}
      <button
        type="button"
        className="primary"
        title={video ? undefined : "Copy, save in the gallery and open in the editor (Enter)"}
        onClick={() => onFinish()}
      >
        {video ? "Record" : "Save"}
      </button>
      <button type="button" onClick={() => void overlayApi.cancel()}>
        Cancel
      </button>
    </div>
  );
}

function Loupe(props: {
  frame: HTMLCanvasElement;
  at: Point;
  rect: Rect | null;
  zoom: number;
  /** The program of the marked window. */
  source: Source | null;
  position: Point;
}) {
  const { frame, at, rect, zoom, source, position } = props;
  const program = source && (source.name || source.file || "Unknown program");
  const ref = useRef<HTMLCanvasElement>(null);
  const [color, setColor] = useState("");

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    // Work in device pixels so every magnified pixel is a sharp square.
    const size = Math.round(LOUPE * devicePixelRatio);
    const cell = Math.max(2, Math.round(zoom * devicePixelRatio));
    canvas.width = canvas.height = size;
    const half = Math.ceil(size / cell / 2);
    const center = Math.floor((size - cell) / 2);
    const start = center - half * cell;
    const count = half * 2 + 1;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(
      frame,
      at.x - half,
      at.y - half,
      count,
      count,
      start,
      start,
      count * cell,
      count * cell,
    );
    if (cell >= 6) {
      ctx.fillStyle = "rgba(128, 128, 128, 0.35)";
      for (let i = 0; i <= count; i++) {
        ctx.fillRect(start + i * cell, 0, 1, size);
        ctx.fillRect(0, start + i * cell, size, 1);
      }
    }
    if (rect) {
      ctx.strokeStyle = "#ff7a45";
      ctx.lineWidth = 2;
      ctx.strokeRect(
        center + (rect.x - at.x) * cell,
        center + (rect.y - at.y) * cell,
        rect.width * cell,
        rect.height * cell,
      );
    }
    ctx.fillStyle = "rgba(255, 122, 69, 0.45)";
    ctx.fillRect(center, 0, cell, center);
    ctx.fillRect(center, center + cell, cell, size);
    ctx.fillRect(0, center, center, cell);
    ctx.fillRect(center + cell, center, size, cell);

    const [r = 0, g = 0, b = 0] = frame.getContext("2d")?.getImageData(at.x, at.y, 1, 1).data ?? [];
    setColor(`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
  }, [frame, at, rect, zoom]);

  return (
    <div className="loupe" style={{ left: position.x, top: position.y, width: LOUPE }}>
      <canvas ref={ref} style={{ width: LOUPE, height: LOUPE }} />
      <div className="numbers">
        <strong>{rect ? `${rect.width} × ${rect.height} px` : `${at.x}, ${at.y}`}</strong>
        <span>{zoom}×</span>
      </div>
      <div className="numbers">
        <span>{rect ? `at ${rect.x}, ${rect.y}` : "+ − magnify"}</span>
        <span>
          <i style={{ background: color }} /> {color}
        </span>
      </div>
      {source && (
        <div className="program">
          <strong>{program}</strong>
          {source.file && source.file !== program && <span>{source.file}</span>}
          {source.title && source.title !== program && <span>{source.title}</span>}
        </div>
      )}
    </div>
  );
}
