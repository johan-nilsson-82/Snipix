import {
  reorder,
  sequenceStart,
  setHighlighter,
  setSequenceStart,
  setStepNumber,
  startSequence,
  swapEnds,
  updateObject,
} from "../core/doc";
import { readableOn } from "../core/render";
import {
  type Annotation,
  ARROW_HEADS,
  type ArrowHead,
  type BubbleShape,
  type Doc,
  type Highlighter,
  type RedactLook,
  type StepLook,
  type StepShape,
} from "../core/types";
import type { TextLanguage } from "../platform/api";
import { Icon } from "./Icon";
import { NumberField } from "./NumberField";
import {
  BUBBLES,
  COLORS,
  FONTS,
  HEAD_LABELS,
  LOOKS,
  SIZE_LIMITS,
  STEP_LOOKS,
  type Style,
  sizeKey,
  type Tool,
  textLanguage,
} from "./tools";

interface Props {
  doc: Doc;
  tool: Tool;
  style: Style;
  selected: Annotation | undefined;
  lockAspect: boolean;
  languages: TextLanguage[];
  onStyle: (style: Partial<Style>) => void;
  onLockAspect: (lock: boolean) => void;
  onCommit: (change: (doc: Doc) => Doc, mergeKey?: string) => void;
  onDelete: () => void;
  onReadAll: () => void;
}

const FONT_TOGGLES = [
  ["bold", "Bold", { fontWeight: 700 }],
  ["italic", "Italic", { fontStyle: "italic" }],
  ["underline", "Underline", { textDecoration: "underline" }],
] as const;

/** Options of the selected annotation, or of the next one to be drawn. */
export function Properties(props: Props) {
  const { doc, tool, style, selected, onStyle, onCommit } = props;
  const nextType = tool === "highlight" && style.highlighter === "marker" ? "marker" : tool;
  const type = selected?.type ?? nextType;
  const look = selected?.type === "redact" ? selected.look : style.look;
  const key = type === "redact" && look === "solid" ? null : sizeKey(type);
  const isHighlight = type === "highlight" || type === "marker";
  const hasColor = (key !== null && type !== "redact") || isHighlight;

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
  const size = selected && "size" in selected ? Math.round(selected.size) : key ? style[key] : 0;
  const text = selected?.type === "text" ? selected : style;
  const ink = selected?.type === "step" ? selected.ink : style.ink;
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
      {isHighlight && (
        <label>
          Style
          <select
            value={type === "marker" ? "marker" : "box"}
            onChange={(e) => {
              const highlighter = e.target.value as Highlighter;
              onStyle({ highlighter });
              if (selected) onCommit((d) => setHighlighter(d, selected.id, highlighter));
            }}
          >
            <option value="marker">Marker</option>
            <option value="box">Box</option>
          </select>
        </label>
      )}
      {type === "redact" && (
        <label>
          Style
          <select
            value={look}
            onChange={(e) => {
              const next = { look: e.target.value as RedactLook };
              change("look", next, next);
            }}
          >
            {Object.entries(LOOKS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      {key && (
        <label>
          {type === "redact" ? "Strength" : "Size"}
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
        <>
          {(["start", "end"] as const).map((side) => (
            <label key={side}>
              {side === "start" ? "Start" : "End"}
              <select
                value={selected?.type === "arrow" ? selected[side] : style[side]}
                onChange={(e) => {
                  const head = { [side]: e.target.value as ArrowHead };
                  change(side, head, head);
                }}
              >
                {ARROW_HEADS.map((head) => (
                  <option key={head} value={head}>
                    {HEAD_LABELS[head]}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label>
            Head size
            <input
              type="range"
              min={50}
              max={300}
              step={10}
              value={selected?.type === "arrow" ? selected.headSize : style.headSize}
              onChange={(e) => {
                const headSize = Number(e.target.value);
                change("headSize", { headSize }, { headSize });
              }}
            />
          </label>
          {selected?.type === "arrow" && (
            <button type="button" onClick={() => onCommit((d) => swapEnds(d, selected.id))}>
              Swap ends
            </button>
          )}
        </>
      )}
      {type === "text" && (
        <>
          <label>
            Font
            <select
              className="font"
              value={text.font}
              onChange={(e) => {
                const font = e.target.value;
                change("font", { font }, { font });
              }}
            >
              {FONTS.map((font) => (
                <option key={font} style={{ fontFamily: `"${font}"` }}>
                  {font}
                </option>
              ))}
            </select>
          </label>
          <div className="group">
            {FONT_TOGGLES.map(([name, label, look]) => (
              <button
                type="button"
                key={name}
                aria-label={label}
                title={label}
                aria-pressed={text[name]}
                className="font-toggle"
                style={look}
                onClick={() => change(name, { [name]: !text[name] }, { [name]: !text[name] })}
              >
                {label[0]}
              </button>
            ))}
          </div>
          <label>
            Bubble
            <select
              value={text.bubble}
              onChange={(e) => {
                const bubble = e.target.value as BubbleShape;
                change("bubble", { bubble }, { bubble });
              }}
            >
              {Object.entries(BUBBLES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {text.bubble !== "none" && (
            <>
              <label>
                Fill
                <input
                  type="color"
                  value={text.fill}
                  onChange={(e) => {
                    const fill = e.target.value;
                    change("fill", { fill }, { fill });
                  }}
                />
              </label>
              <div className="group">
                <label>
                  Outline
                  <input
                    type="color"
                    value={text.outline ?? color}
                    onChange={(e) => {
                      const outline = e.target.value;
                      change("outline", { outline }, { outline });
                    }}
                  />
                </label>
                {text.outline && (
                  <button
                    type="button"
                    className="font-toggle"
                    title="Same color as the text"
                    aria-label="Outline in the same color as the text"
                    onClick={() => change("outline", { outline: null }, { outline: null })}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
      {type === "step" && (
        <>
          <label>
            Style
            <select
              value={selected?.type === "step" ? selected.look : style.stepLook}
              onChange={(e) => {
                const stepLook = e.target.value as StepLook;
                change("look", { stepLook }, { look: stepLook });
              }}
            >
              {Object.entries(STEP_LOOKS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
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
          <div className="group">
            <label>
              Number color
              <input
                type="color"
                value={ink ?? readableOn(color)}
                onChange={(e) => change("ink", { ink: e.target.value }, { ink: e.target.value })}
              />
            </label>
            {ink && (
              <button
                type="button"
                className="font-toggle"
                title="Automatic: black or white"
                aria-label="Automatic number color"
                onClick={() => change("ink", { ink: null }, { ink: null })}
              >
                <Icon name="close" />
              </button>
            )}
          </div>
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
      {type === "redact" && (
        <span className="hint">
          Use Black out for passwords. The saved file changes when you save.
        </span>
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
      {type === "ocr" && (
        <>
          <label>
            Language
            <select
              value={textLanguage(style, props.languages)}
              onChange={(e) => onStyle({ language: e.target.value })}
            >
              {props.languages.map(({ tag, name }) => (
                <option key={tag} value={tag}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <span className="hint">Drag over the text to copy, or</span>
          <button type="button" onClick={props.onReadAll}>
            Read whole picture
          </button>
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
