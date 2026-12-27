import { useEffect, useState } from "react";
import {
  MAX_STEP,
  reorder,
  sequenceStart,
  setSequenceStart,
  setStepNumber,
  startSequence,
  updateObject,
} from "../core/doc";
import type { Annotation, ArrowHead, Doc, StepShape } from "../core/types";
import { Icon } from "./Icon";
import { COLORS, SIZE_LIMITS, type Style, sizeKey, type Tool } from "./tools";

interface Props {
  doc: Doc;
  tool: Tool;
  style: Style;
  selected: Annotation | undefined;
  lockAspect: boolean;
  onStyle: (style: Partial<Style>) => void;
  onLockAspect: (lock: boolean) => void;
  onCommit: (change: (doc: Doc) => Doc, mergeKey?: string) => void;
  onDelete: () => void;
}

/** Lets the field be empty while typing; only real numbers are applied. */
function NumberField(props: {
  label: string;
  id?: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const { label, id, value, onChange } = props;
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label>
      {label}
      <input
        id={id}
        type="number"
        min={0}
        max={MAX_STEP}
        value={text}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value !== "") onChange(Number(e.target.value));
        }}
        onBlur={() => setText(String(value))}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
    </label>
  );
}

/** Options of the selected annotation, or of the next one to be drawn. */
export function Properties(props: Props) {
  const { doc, tool, style, selected, onStyle, onCommit } = props;
  const type = selected?.type ?? tool;
  const key = sizeKey(type);
  const isHighlight = type === "highlight";
  const hasColor = key !== null || isHighlight;

  /** Applies to the selection and becomes the default for what comes next. */
  const change = (name: string, forNext: Partial<Style>, forSelected: object) => {
    onStyle(forNext);
    if (!selected) return;
    const { id } = selected;
    onCommit(
      (d) => updateObject(d, id, (o) => ({ ...o, ...forSelected }) as Annotation),
      `${name}:${id}`,
    );
  };
  const setColor = (color: string) =>
    change("color", isHighlight ? { highlight: color } : { color }, { color });

  const color =
    selected && "color" in selected ? selected.color : isHighlight ? style.highlight : style.color;
  const size = selected && "size" in selected ? selected.size : key ? style[key] : 0;
  const sequence = selected?.type === "step" ? selected.sequence : doc.sequenceStarts.length - 1;

  return (
    <div className="properties" role="toolbar" aria-label="Annotation options">
      {hasColor && (
        <div className="group">
          {COLORS.map((c) => (
            <button
              type="button"
              key={c}
              className="swatch"
              style={{ background: c }}
              aria-label={`Color ${c}`}
              aria-pressed={c === color}
              onClick={() => setColor(c)}
            />
          ))}
          <input
            type="color"
            aria-label="Custom color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </div>
      )}
      {key && (
        <label>
          {type === "step" ? "Marker size" : "Size"}
          <input
            type="range"
            min={SIZE_LIMITS[key][0]}
            max={SIZE_LIMITS[key][1]}
            value={size}
            onChange={(e) => {
              const value = Number(e.target.value);
              change("size", { [key]: value }, { size: value });
            }}
          />
          <span className="numbers size">{size}</span>
        </label>
      )}
      {type === "arrow" && (
        <label>
          Head
          <select
            value={selected?.type === "arrow" ? selected.head : style.head}
            onChange={(e) => {
              const head = e.target.value as ArrowHead;
              change("head", { head }, { head });
            }}
          >
            <option value="filled">Filled</option>
            <option value="open">Open</option>
            <option value="double">Both ends</option>
          </select>
        </label>
      )}
      {type === "step" && (
        <>
          <label>
            Shape
            <select
              value={selected?.type === "step" ? selected.shape : style.shape}
              onChange={(e) => {
                const shape = e.target.value as StepShape;
                change("shape", { shape }, { shape });
              }}
            >
              <option value="circle">Circle</option>
              <option value="square">Square</option>
            </select>
          </label>
          <label>
            Number size
            <input
              type="range"
              min={40}
              max={150}
              step={5}
              value={selected?.type === "step" ? selected.digits : style.digits}
              onChange={(e) => {
                const digits = Number(e.target.value);
                change("digits", { digits }, { digits });
              }}
            />
          </label>
          {selected?.type === "step" ? (
            <NumberField
              key={selected.id}
              label="Number"
              id="step-number"
              value={selected.n}
              onChange={(n) =>
                onCommit((d) => setStepNumber(d, selected.id, n), `number:${selected.id}`)
              }
            />
          ) : (
            <NumberField
              label="Start at"
              value={sequenceStart(doc, sequence)}
              onChange={(n) =>
                onCommit((d) => setSequenceStart(d, sequence, n), `start:${sequence}`)
              }
            />
          )}
          <button type="button" onClick={() => onCommit(startSequence)}>
            New sequence
          </button>
        </>
      )}
      {type === "image" && (
        <label>
          <input
            type="checkbox"
            checked={props.lockAspect}
            onChange={(e) => props.onLockAspect(e.target.checked)}
          />
          Lock aspect ratio
        </label>
      )}
      {type === "crop" && (
        <>
          <span className="hint">Drag over the part to keep.</span>
          {doc.crop && (
            <button type="button" onClick={() => onCommit((d) => ({ ...d, crop: null }))}>
              Remove crop
            </button>
          )}
        </>
      )}
      {type === "select" && (
        <span className="hint">Click an annotation to change it, or pick a tool.</span>
      )}
      {selected && (
        <div className="group end">
          <button
            type="button"
            title="Bring to front ( ] one step )"
            aria-label="Bring to front"
            onClick={() => onCommit((d) => reorder(d, selected.id, "front"))}
          >
            <Icon name="front" />
          </button>
          <button
            type="button"
            title="Send to back ( [ one step )"
            aria-label="Send to back"
            onClick={() => onCommit((d) => reorder(d, selected.id, "back"))}
          >
            <Icon name="back" />
          </button>
          <button
            type="button"
            title="Delete (Del)"
            aria-label="Delete annotation"
            onClick={props.onDelete}
          >
            <Icon name="delete" />
          </button>
        </div>
      )}
    </div>
  );
}
