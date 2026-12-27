import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { removeObject, reorder, setStepNumber, swapEnds } from "../core/doc";
import { clamp } from "../core/geometry";
import type { Annotation, Doc, Point } from "../core/types";
import { NumberField } from "./NumberField";

/** Right-click menu of one annotation. */
export function ObjectMenu(props: {
  object: Annotation;
  at: Point;
  onCommit: (change: (doc: Doc) => Doc, mergeKey?: string) => void;
  onEditText: () => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const { object, at, onCommit, onEditText, onDeleted, onClose } = props;
  const { id } = object;
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(at);

  useLayoutEffect(() => {
    const menu = ref.current;
    const host = menu?.parentElement;
    if (!menu || !host) return;
    setPosition({
      x: clamp(at.x, 0, Math.max(0, host.clientWidth - menu.offsetWidth - 4)),
      y: clamp(at.y, 0, Math.max(0, host.clientHeight - menu.offsetHeight - 4)),
    });
    menu.querySelector<HTMLElement>("input, button")?.focus();
  }, [at]);

  useEffect(() => {
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("wheel", outside, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("wheel", outside, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const item = (label: string, action: () => void) => (
    <button
      type="button"
      onClick={() => {
        action();
        onClose();
      }}
    >
      {label}
    </button>
  );

  return (
    <div
      ref={ref}
      className="object-menu"
      role="toolbar"
      aria-label="Annotation menu"
      style={{ left: position.x, top: position.y }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      {object.type === "step" && (
        <NumberField
          label="Number"
          value={object.n}
          onChange={(n) => onCommit((d) => setStepNumber(d, id, n), `number:${id}`)}
          onDone={onClose}
        />
      )}
      {object.type === "arrow" && item("Swap ends", () => onCommit((d) => swapEnds(d, id)))}
      {object.type === "text" && item("Edit text", onEditText)}
      {item("Bring to front", () => onCommit((d) => reorder(d, id, "front")))}
      {item("Send to back", () => onCommit((d) => reorder(d, id, "back")))}
      {item("Delete", () => {
        onCommit((d) => removeObject(d, id));
        onDeleted();
      })}
    </div>
  );
}
