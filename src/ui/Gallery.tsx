import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { dateTitle, groupByDate, LEVELS, type Level, zoomLevel } from "../core/dates";
import type { SavedCapture } from "../platform/api";
import { DeleteButton } from "./DeleteButton";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { FolderButton, RenameButton } from "./RenameDialog";
import { CaptureName, captureTitle, dayFormat, Thumbnail } from "./Thumbnail";

const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

const LEVEL_NAMES: Record<Level, string> = { years: "Years", months: "Months", days: "Days" };
/** How far the wheel has to turn for one level; a touchpad sends many small steps. */
const WHEEL_STEP = 60;
/** Milliseconds before the wheel can change the level again. */
const WHEEL_PAUSE = 250;

/** Height of a date, which stays at the top while its pictures scroll by. */
const HEADING = 40;

/** All saved captures by date, newest first. */
export function Gallery(props: {
  captures: SavedCapture[];
  activePath: string | null;
  onOpen: (capture: SavedCapture) => void;
  /** Resolves to a message about what happened. */
  onDelete: (captures: SavedCapture[], forGood: boolean) => Promise<string>;
  onRename: (capture: SavedCapture) => void;
  /** Resolves to what went wrong, if anything. */
  onShow: (capture: SavedCapture) => Promise<string>;
  onClose: () => void;
}) {
  const { captures, activePath, onOpen, onDelete, onRename, onShow, onClose } = props;
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  /** Where a range starts when Shift is held. */
  const last = useRef<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [level, setLevel] = useState<Level>("days");
  /** The picture that stays in place when the level changes. */
  const anchor = useRef<{ path: string; top: number } | null>(null);

  /** Keeps the given picture in place, or else the first one that is at this height or below. */
  const changeLevel = useCallback((next: Level, at: { y?: number; path?: string }) => {
    const list = grid.current;
    if (!list) return;
    const { top } = list.getBoundingClientRect();
    const tiles = [...list.querySelectorAll<HTMLElement>("[data-path]")];
    const tile = at.path
      ? tiles.find((t) => t.dataset.path === at.path)
      : tiles.find((t) => t.getBoundingClientRect().bottom > (at.y ?? top + HEADING));
    anchor.current = tile?.dataset.path
      ? {
          path: tile.dataset.path,
          // Below the date, which would cover it.
          top: Math.max(HEADING, (at.y ?? tile.getBoundingClientRect().top) - top),
        }
      : null;
    setLevel(next);
  }, []);

  useLayoutEffect(() => {
    const [list, kept] = [grid.current, anchor.current];
    anchor.current = null;
    const tile =
      kept &&
      [...(list?.querySelectorAll<HTMLElement>("[data-path]") ?? [])].find(
        (t) => t.dataset.path === kept.path,
      );
    if (!list || !tile) return;
    list.scrollTop +=
      tile.getBoundingClientRect().top - list.getBoundingClientRect().top - kept.top;
  }, [level]);

  // Otherwise the dialog gives the keyboard to its first button.
  useEffect(() => grid.current?.focus(), []);

  // Not as a React handler, because those cannot stop the page itself from zooming.
  useEffect(() => {
    const list = grid.current;
    if (!list) return;
    let [turned, last] = [0, 0];
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.timeStamp - last < WHEEL_PAUSE) return;
      turned = Math.sign(turned) === -Math.sign(e.deltaY) ? e.deltaY : turned + e.deltaY;
      if (Math.abs(turned) < WHEEL_STEP) return;
      const under = (e.target as Element).closest<HTMLElement>("[data-path]");
      changeLevel(zoomLevel(level, turned < 0 ? 1 : -1), {
        y: under?.getBoundingClientRect().top ?? e.clientY,
        path: under?.dataset.path,
      });
      [turned, last] = [0, e.timeStamp];
    };
    list.addEventListener("wheel", onWheel, { passive: false });
    return () => list.removeEventListener("wheel", onWheel);
  }, [level, changeLevel]);
  // Files can disappear while the gallery is open.
  const chosen = captures.filter((c) => ticked.has(c.path));

  const tick = (capture: SavedCapture, on: boolean, range: boolean) => {
    const to = captures.indexOf(capture);
    const start = range ? captures.findIndex((c) => c.path === last.current) : -1;
    const from = start < 0 ? to : start;
    const next = new Set(ticked);
    for (const { path } of captures.slice(Math.min(from, to), Math.max(from, to) + 1)) {
      if (on) next.add(path);
      else next.delete(path);
    }
    last.current = capture.path;
    setTicked(next);
    setMessage("");
  };

  const remove = async (targets: SavedCapture[], forGood = false) => {
    if (busy || targets.length === 0) return;
    setBusy(true);
    setMessage(await onDelete(targets, forGood));
    setBusy(false);
    // The button that had the focus is gone; the shortcuts should keep working.
    grid.current?.focus();
  };

  return (
    <Dialog title={`All pictures (${captures.length})`} className="gallery" onClose={onClose}>
      <fieldset className="levels" title="Ctrl+wheel changes this too">
        <legend>Group by</legend>
        {LEVELS.toReversed().map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={l === level}
            onClick={() => changeLevel(l, {})}
          >
            {LEVEL_NAMES[l]}
          </button>
        ))}
      </fieldset>
      <div className="gallery-actions">
        <span role="status">{message || (chosen.length > 0 && `${chosen.length} selected`)}</span>
        {chosen.length > 0 && (
          <>
            <button type="button" onClick={() => setTicked(new Set())}>
              Clear
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => remove(chosen)}
            >
              Delete
            </button>
          </>
        )}
        <button type="button" aria-label="Close gallery" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: shortcuts for the controls inside */}
      <div
        ref={grid}
        tabIndex={-1}
        className={`gallery-grid ${level}`}
        onKeyDown={(e) => {
          if (e.key === "F2") {
            const focused = (e.target as Element).closest<HTMLElement>("[data-path]");
            const capture =
              captures.find((c) => c.path === focused?.dataset.path) ??
              (chosen.length === 1 ? chosen[0] : undefined);
            if (capture) onRename(capture);
          }
          // The delete key of a Mac is called Backspace.
          if (e.key === "Delete" || e.key === "Backspace") void remove(chosen);
          if (e.key.toLowerCase() === "a" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            setTicked(new Set(captures.map((c) => c.path)));
            setMessage("");
          }
        }}
      >
        {groupByDate(captures, level).map(({ start, items }) => (
          <section key={start.getTime()}>
            <h3>
              {level === "days" ? (
                dateTitle(start, level, new Date())
              ) : (
                <button
                  type="button"
                  title={level === "years" ? "Show its months" : "Show its days"}
                  onClick={() => changeLevel(zoomLevel(level, 1), { path: items[0]?.path, y: 0 })}
                >
                  {dateTitle(start, level, new Date())}
                </button>
              )}
              <span>{items.length}</span>
            </h3>
            <div className="tiles">
              {items.map((capture) => (
                // biome-ignore lint/a11y/noStaticElementInteractions: the buttons inside do the same
                <div
                  key={capture.path}
                  className="tile"
                  data-path={capture.path}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onRename(capture);
                  }}
                >
                  <button
                    type="button"
                    title={capture.path}
                    aria-current={capture.path === activePath}
                    onClick={() => onOpen(capture)}
                  >
                    <Thumbnail capture={capture} />
                    <strong>
                      <CaptureName capture={capture} />
                    </strong>
                    <span>
                      {(level === "days" ? timeFormat : dayFormat).format(capture.created)}
                    </span>
                  </button>
                  <input
                    type="checkbox"
                    aria-label={`Select ${captureTitle(capture)}`}
                    title="Select (hold Shift for a range)"
                    checked={ticked.has(capture.path)}
                    onChange={(e) =>
                      tick(capture, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)
                    }
                  />
                  <FolderButton
                    capture={capture}
                    onShow={async () => setMessage(await onShow(capture))}
                  />
                  <RenameButton capture={capture} onRename={() => onRename(capture)} />
                  <DeleteButton
                    capture={capture}
                    disabled={busy}
                    onDelete={(forGood) => remove([capture], forGood)}
                  />
                </div>
              ))}
            </div>
          </section>
        ))}
        {captures.length === 0 && <p>No pictures.</p>}
      </div>
    </Dialog>
  );
}
