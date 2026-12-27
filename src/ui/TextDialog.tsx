import { useEffect, useRef, useState } from "react";
import { fromText, type Grid, isTable, toText } from "../core/layout";
import { api, errorMessage, type SavedCapture } from "../platform/api";
import { Dialog } from "./Dialog";
import { captureTitle } from "./Thumbnail";

/** Text read from a picture. Corrections go straight into its file. */
export function TextDialog(props: {
  item: SavedCapture;
  /** What just happened to it, if anything. */
  message: string;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { name } = props.item;
  const [text, setText] = useState<string | null>(null);
  const [asTable, setAsTable] = useState(false);
  const [message, setMessage] = useState(props.message);
  const saved = useRef("");

  useEffect(() => {
    api.openText(name).then(
      (content) => {
        saved.current = content;
        setText(content);
        setAsTable(isTable(fromText(content)));
      },
      (e) => setMessage(errorMessage(e)),
    );
  }, [name]);

  const save = async () => {
    if (text === null || text === saved.current) return;
    await api.saveText(text, name);
    saved.current = text;
    props.onSaved();
  };
  const run = (action: () => Promise<unknown>, done?: string) =>
    action().then(
      () => done && setMessage(done),
      (e) => setMessage(errorMessage(e)),
    );
  const close = () => run(() => save().then(props.onClose));

  const table = text !== null && asTable;
  return (
    <Dialog
      title={captureTitle(props.item)}
      className={table ? "text-dialog wide" : "text-dialog"}
      onClose={close}
    >
      <p role="status">{message || "Click to correct mistakes. Changes are saved."}</p>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: saves when the focus leaves a field */}
      <div onBlur={() => run(save)}>
        {table ? (
          <Sheet grid={fromText(text)} onChange={(grid) => setText(toText(grid))} />
        ) : (
          <textarea
            aria-label="Text from the picture"
            value={text ?? ""}
            rows={14}
            wrap={text?.includes("\t") ? "off" : "soft"}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </div>
      <div className="buttons">
        {text?.includes("\t") && (
          <button type="button" onClick={() => setAsTable(!asTable)}>
            {asTable ? "Show as text" : "Show as table"}
          </button>
        )}
        <button type="button" onClick={() => run(() => api.showInFolder(name))}>
          Show in folder
        </button>
        <button
          type="button"
          disabled={!text}
          title={table ? "Paste it into Excel to get the same columns" : undefined}
          onClick={() =>
            run(
              () => api.copyText(text ?? ""),
              table ? "Copied. Paste it into Excel to get the same columns." : "Copied.",
            )
          }
        >
          Copy
        </button>
        <button type="button" className="primary" onClick={close}>
          Close
        </button>
      </div>
    </Dialog>
  );
}

/** A, B … Z, AA, like a spreadsheet. */
const columnName = (index: number): string =>
  (index >= 26 ? columnName(Math.floor(index / 26) - 1) : "") +
  String.fromCharCode(65 + (index % 26));

function Sheet({ grid, onChange }: { grid: Grid; onChange: (grid: Grid) => void }) {
  const body = useRef<HTMLTableSectionElement>(null);
  const widths = (grid[0] ?? []).map((_, column) =>
    Math.min(48, Math.max(4, ...grid.map((row) => row[column]?.length ?? 0))),
  );
  const focus = (row: number, column: number) =>
    body.current?.rows[row]?.cells[column + 1]?.querySelector("input")?.focus();
  return (
    <div className="sheet">
      <table>
        <thead>
          <tr>
            <th aria-label="Row" />
            {widths.map((_, column) => (
              <th key={columnName(column)}>{columnName(column)}</th>
            ))}
          </tr>
        </thead>
        <tbody ref={body}>
          {grid.map((cells, row) => (
            <tr key={row}>
              <th>{row + 1}</th>
              {cells.map((cell, column) => (
                <td key={columnName(column)}>
                  <input
                    aria-label={`${columnName(column)}${row + 1}`}
                    value={cell}
                    spellCheck={false}
                    style={{ width: `${(widths[column] ?? 4) + 3}ch` }}
                    onChange={(e) =>
                      onChange(
                        grid.map((r, i) =>
                          i === row ? r.map((c, j) => (j === column ? e.target.value : c)) : r,
                        ),
                      )
                    }
                    onKeyDown={(e) => {
                      const step = { Enter: 1, ArrowDown: 1, ArrowUp: -1 }[e.key];
                      if (step) focus(row + step, column);
                    }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
