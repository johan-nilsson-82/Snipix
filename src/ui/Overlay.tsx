import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { CORNERS, type Corner, clamp, cornerPoint } from "../core/geometry";
import {
  firstPixel,
  lastPixel,
  moveEdges,
  movePoint,
  moveRect,
  placeBeside,
  type Size,
  spanRect,
  toPixel,
} from "../core/selection";
import type { Point, Rect } from "../core/types";
import { api, type CaptureAction, errorMessage, on, overlayApi } from "../platform/api";
import { paint } from "../platform/images";

type Drag =
  { kind: "span"; anchor: Point; pointer: boolean } | { kind: "move"; from: Point; rect: Rect };

const LOUPE = 176;
const ZOOMS = [4, 6, 8, 12, 16, 24];
/** Smaller drags, in pixels, are taken as an accidental click. */
const MIN_DRAG = 4;
const ZOOM_KEY = "loupe-zoom";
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
  const [error, setError] = useState("");
  const [adjust, setAdjust] = useState(false);
  const [zoom, setZoom] = useState(() => Number(localStorage.getItem(ZOOM_KEY)) || 8);

  useEffect(() => {
    let live = true;
    Promise.all([overlayApi.frame(), api.settings()])
      .then(([pixels, settings]) => {
        if (!live || !frameRef.current) return;
        setAdjust(settings.adjustSelection);
        paint(frameRef.current, pixels);
        setFrame({ width: pixels.width, height: pixels.height });
        setCursor({ x: pixels.width >> 1, y: pixels.height >> 1 });
        void overlayApi.ready();
      })
      .catch(() => overlayApi.cancel());
    return () => {
      live = false;
    };
  }, []);

  useEffect(
    () =>
      on<string>("overlay-claimed", (owner) => {
        if (owner === label) return;
        setRect(null);
        setDrag(null);
        setActive(false);
      }),
    [label, setRect],
  );

  const activate = () => {
    if (active) return;
    setActive(true);
    void overlayApi.focus();
    void overlayApi.claim(label);
  };

  const finish = useCallback((area: Rect | null, action: CaptureAction) => {
    if (area) overlayApi.finish(area, action).catch((e) => setError(errorMessage(e)));
  }, []);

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
            ? moveEdges(rect, "end", dx, dy, frame)
            : e.altKey
              ? moveEdges(rect, "start", dx, dy, frame)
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
        else finish(rect, "save");
      } else if (e.key === " " && !drag) {
        setDrag({ kind: "span", anchor: cursor, pointer: false });
        setRect(spanRect(cursor, cursor));
      } else if (e.key === "+" || e.key === "-") {
        changeZoom(e.key === "+" ? 1 : -1);
      } else if (ctrl && e.key.toLowerCase() === "a") {
        setDrag(null);
        const all = { x: 0, y: 0, ...frame };
        setRect(all);
        if (!adjust) finish(all, "save");
      } else if (ctrl && e.key.toLowerCase() === "c") {
        finish(rect, "copy");
      } else if (ctrl && e.key.toLowerCase() === "s") {
        finish(rect, "save");
      } else {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [frame, cursor, rect, drag, adjust, setRect, finish, changeZoom]);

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
    if (e.movementX === 0 && e.movementY === 0) return;
    if (rect && !drag) return;
    setCursor(at);
    if (drag?.kind === "span") setRect(spanRect(drag.anchor, at));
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
    if (!isClick && !adjust) finish(area, "save");
  };

  const css = frame ? viewport.width / frame.width : 1;
  const box = rect && {
    x: rect.x * css,
    y: rect.y * css,
    width: rect.width * css,
    height: rect.height * css,
  };
  const loupeSize = { width: LOUPE, height: LOUPE + 48 };
  const pointer = { x: (cursor.x + 0.5) * css, y: (cursor.y + 0.5) * css };
  const showLoupe = frame && active;

  return (
    <div
      className="overlay"
      role="application"
      aria-label="Select a region"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onWheel={(e) => changeZoom(e.deltaY < 0 ? 1 : -1)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={frameRef} className="overlay-frame" />
      {box ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: Enter does the same as a double click
        <div
          className="selection"
          data-move=""
          onDoubleClick={() => finish(rect, "save")}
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
          position={placeBeside(pointer, loupeSize, viewport)}
        />
      )}
      {adjust && box && rect && !drag && (
        <OverlayActions box={box} viewport={viewport} rect={rect} onAction={finish} />
      )}
      {active && !rect && (
        <p className="overlay-help">
          Drag to select. Arrow keys move one pixel, Space starts a selection, Ctrl+A takes the
          whole display, Esc cancels.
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
  onAction: (rect: Rect, action: CaptureAction) => void;
}) {
  const { box, viewport, rect, onAction } = props;
  const width = 270;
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
      <button type="button" className="primary" onClick={() => onAction(rect, "save")}>
        Save
      </button>
      <button type="button" onClick={() => onAction(rect, "copy")}>
        Copy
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
  position: Point;
}) {
  const { frame, at, rect, zoom, position } = props;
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
        <span>{rect ? `at ${rect.x}, ${rect.y}` : "scroll to zoom"}</span>
        <span>
          <i style={{ background: color }} /> {color}
        </span>
      </div>
    </div>
  );
}
