import type { Rect } from "./types";

/** Turns recognized words back into the rows, columns and indents they had in the picture. */

export interface Word extends Rect {
  text: string;
  /** Words the recognizer saw as one line have the same number. */
  line: number;
}

/** Cells of each row. Text without columns has one cell a row, after empty ones for its indent. */
export type Grid = string[][];

/** Words that belong together. */
interface Piece {
  words: Word[];
  left: number;
  right: number;
}
interface Row {
  pieces: Piece[];
  top: number;
  bottom: number;
}
interface Span {
  left: number;
  right: number;
}

/** Gaps in the height of the letters. A normal space is about a third. */
const COLUMN_GAP = 1.2;
const NARROW_GAP = 0.5;

const right = (r: Rect) => r.x + r.width;
const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const overlap = (a: Span, b: Span) => Math.min(a.right, b.right) - Math.max(a.left, b.left);
const textOf = (piece: Piece) => piece.words.map((w) => w.text).join(" ");

const pieceOf = (words: Word[]): Piece => ({
  words,
  left: Math.min(...words.map((w) => w.x)),
  right: Math.max(...words.map(right)),
});

/**
 * Completes the first reading with the others. They only add words where it saw
 * nothing, and digits or decimal signs that it lost.
 */
export function combine([first = [], ...others]: Word[][]): Word[] {
  const words = [...first];
  let line = Math.max(-1, ...first.map((w) => w.line));
  for (const other of others) {
    const letter = median(words.map((w) => w.height));
    for (const word of other) {
      const under = words.filter((w) => covers(w, word) || covers(word, w));
      const [old] = under;
      if (!old) {
        const usual = word.height > letter * 0.5 && word.height < letter * 2;
        if (letter === 0 || (usual && /[\p{L}\p{N}]/u.test(word.text))) {
          line += 1;
          words.push({ ...word, line });
        }
      } else if (under.length === 1 && isFuller(word.text, old.text)) {
        words[words.indexOf(old)] = { ...word, line: old.line };
      }
    }
  }
  return words;
}

/** Whether they share a good part of the smaller one. */
function covers(a: Rect, b: Rect): boolean {
  const width = Math.min(right(a), right(b)) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 && width * height > (a.width * a.height) / 4;
}

/** The same number with more of it: 54,00 for 5400, or 100,00 for 1. */
function isFuller(text: string, old: string): boolean {
  if (!/^\d[\d.,]*\d$/.test(text) || !/^[\d.,]+$/.test(old)) return false;
  const [now, before] = [text, old].map((t) => t.replace(/[.,]/g, "")) as [string, string];
  return text.length > old.length && now.startsWith(before) && /[.,]/.test(text);
}

export function arrange(all: Word[]): Grid {
  // Table borders are often read as characters.
  const words = all.filter((w) => !/^[|¦]+$/.test(w.text));
  if (words.length === 0) return [];
  const letter = median(words.map((w) => w.height));
  const rows = findRows(words).map((row) => ({ ...row, pieces: split(row.pieces, letter) }));
  const columns = findColumns(rows);
  if (columns.length < 2) return plain(rows, words);

  const cells = rows.map((row) => {
    // Titles have larger letters, and so larger spaces.
    const own = median(row.pieces.flatMap((p) => p.words.map((w) => w.height)));
    return fillColumns(row, columns, Math.max(letter, own));
  });
  if (!isProse(cells)) return trim(cells);
  // Text set in columns is read one column after the other.
  return columns.flatMap((_, i) => cells.flatMap((row) => (row[i] ? [[row[i]]] : [])));
}

/** Lines at the same height are one row, even if the recognizer kept them apart. */
function findRows(words: Word[]): Row[] {
  const lines = new Map<number, Word[]>();
  for (const word of words) lines.set(word.line, [...(lines.get(word.line) ?? []), word]);
  const parts = [...lines.values()]
    .map((line) => ({
      pieces: [pieceOf(line)],
      top: Math.min(...line.map((w) => w.y)),
      bottom: Math.max(...line.map((w) => w.y + w.height)),
    }))
    .sort((a, b) => a.top + a.bottom - b.top - b.bottom);
  const rows: Row[] = [];
  for (const part of parts) {
    const row = rows.at(-1);
    const shared = row ? Math.min(row.bottom, part.bottom) - Math.max(row.top, part.top) : 0;
    const beside = row?.pieces.every((p) => overlap(p, part.pieces[0] as Piece) <= 0);
    if (row && beside && shared > Math.min(row.bottom - row.top, part.bottom - part.top) / 2) {
      row.pieces.push(...part.pieces);
      row.top = Math.min(row.top, part.top);
      row.bottom = Math.max(row.bottom, part.bottom);
    } else rows.push(part);
  }
  return rows;
}

/** Joins the words of a row into pieces with a wide gap between them. */
function split(pieces: Piece[], letter: number): Piece[] {
  return cut(
    pieces.flatMap((p) => p.words),
    (from, to) => to - from > letter * COLUMN_GAP,
  );
}

function cut(words: Word[], isGap: (from: number, to: number) => boolean): Piece[] {
  const groups: Word[][] = [];
  let end = Number.NEGATIVE_INFINITY;
  for (const word of [...words].sort((a, b) => a.x - b.x)) {
    if (groups.length === 0 || isGap(end, word.x)) groups.push([]);
    groups.at(-1)?.push(word);
    end = Math.max(end, right(word));
  }
  return groups.map(pieceOf);
}

/** Where pieces of different rows stand below each other; empty if this is no table. */
function findColumns(rows: Row[]): Span[] {
  const divided = rows.filter((row) => row.pieces.length > 1);
  if (divided.length < 2) return [];
  // A piece that lies across two columns in most other rows says nothing about their place.
  const spans = divided.flatMap((row) =>
    row.pieces.filter((piece) => {
      const below = divided.map((r) => r.pieces.filter((p) => overlap(p, piece) > 0).length);
      return below.filter((n) => n > 1).length <= below.filter((n) => n === 1).length;
    }),
  );
  const columns: (Span & { rows: number })[] = [];
  for (const { left, right } of spans.sort((a, b) => a.left - b.left)) {
    const column = columns.at(-1);
    if (column && left < column.right) {
      column.right = Math.max(column.right, right);
      column.rows += 1;
    } else columns.push({ left, right, rows: 1 });
  }
  // Two gaps in a text that happen to be there do not line up.
  return columns.filter((c) => c.rows > 1).length > 1 ? columns : [];
}

function fillColumns(row: Row, columns: Span[], letter: number): string[] {
  // With the columns known, a smaller gap is enough where one of them ends.
  const pieces = cut(
    row.pieces.flatMap((p) => p.words),
    (from, to) =>
      to - from > letter * COLUMN_GAP ||
      (to - from > letter * NARROW_GAP &&
        columns.some((c, i) => {
          const next = columns[i + 1];
          return (
            next &&
            from <= next.left &&
            to >= c.right &&
            overlap({ left: from, right: to }, { left: c.right, right: next.left }) > 0
          );
        })),
  );
  const cells = columns.map(() => "");
  for (const piece of pieces) {
    const at = columns.findIndex((c) => overlap(c, piece) > 0);
    const nearest = columns.reduce(
      (best, c, i) => (overlap(c, piece) > overlap(columns[best] as Span, piece) ? i : best),
      0,
    );
    const index = at < 0 ? nearest : at;
    cells[index] = [cells[index], textOf(piece)].filter(Boolean).join(" ");
  }
  return cells;
}

/** Newspaper columns: long lines of words side by side, in most rows. */
function isProse(cells: Grid): boolean {
  const wordy = (cells[0] ?? []).filter((_, i) => {
    const counts = cells.flatMap((row) => (row[i] ? [row[i].split(" ").length] : []));
    return counts.length >= 4 && median(counts) >= 4;
  });
  return wordy.length > 1 && wordy.length === cells[0]?.length;
}

/** Without columns and rows that are empty everywhere. */
function trim(cells: Grid): Grid {
  const used = (cells[0] ?? []).map((_, i) => cells.some((row) => row[i]));
  return cells.map((row) => row.filter((_, i) => used[i])).filter((row) => row.some(Boolean));
}

function plain(rows: Row[], words: Word[]): Grid {
  const character = median(words.map((w) => w.width / w.text.length));
  const starts = rows.map((row) => Math.min(...row.pieces.map((p) => p.left)));
  const edge = Math.min(...starts);
  const levels: number[] = [edge];
  for (const start of [...starts].sort((a, b) => a - b)) {
    if (start - (levels.at(-1) as number) > character * 1.5) levels.push(start);
  }
  // Many different starts mean centered text rather than indents.
  const indented = levels.length <= 1 + rows.length / 2;
  const pitch = median(rows.slice(1).map((row, i) => row.top - (rows[i] as Row).top));
  return rows.flatMap((row, i) => {
    const start = starts[i] as number;
    const level = indented ? levels.findLastIndex((l) => l <= start) : 0;
    const line = [...Array<string>(level).fill(""), row.pieces.map(textOf).join(" ")];
    const before = rows[i - 1];
    return before && row.top - before.top > pitch * 1.6 ? [[""], line] : [line];
  });
}

/** More than indented text: some row has several filled cells. */
export const isTable = (grid: Grid) => grid.some((row) => row.filter(Boolean).length > 1);

/** Tabs between cells, which spreadsheets paste as columns. */
export const toText = (grid: Grid) => grid.map((row) => row.join("\t").trimEnd()).join("\n");

export const fromText = (text: string): Grid => {
  const rows = text.split(/\r?\n/).map((line) => line.split("\t"));
  const width = Math.max(...rows.map((row) => row.length));
  return rows.map((row) => [...row, ...Array<string>(width - row.length).fill("")]);
};
