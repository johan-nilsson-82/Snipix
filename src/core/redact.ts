import { clamp } from "./geometry";

/**
 * Replaces RGBA pixels by averages of blocks at least `block` pixels wide. Both
 * looks contain nothing but these averages; blur only blends between them.
 * Returns whether the result is opaque everywhere.
 */
export function hidePixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  block: number,
  smooth: boolean,
): boolean {
  // Blocks are stretched to fit: a leftover sliver would show its pixels as they are.
  const cols = Math.max(1, Math.floor(width / block));
  const rows = Math.max(1, Math.floor(height / block));
  const left = (col: number) => Math.round((col * width) / cols);
  const top = (row: number) => Math.round((row * height) / rows);

  // Red, green and blue are weighted by alpha.
  const cells = new Float32Array(cols * rows * 4);
  let opaque = true;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const [x0, x1, y0, y1] = [left(col), left(col + 1), top(row), top(row + 1)];
      let [red, green, blue, alpha] = [0, 0, 0, 0];
      for (let y = y0; y < y1; y++) {
        for (let i = (y * width + x0) * 4, end = (y * width + x1) * 4; i < end; i += 4) {
          const a = data[i + 3] as number;
          red += (data[i] as number) * a;
          green += (data[i + 1] as number) * a;
          blue += (data[i + 2] as number) * a;
          alpha += a;
        }
      }
      const count = (x1 - x0) * (y1 - y0);
      if (alpha < count * 255) opaque = false;
      cells.set([red / count, green / count, blue / count, alpha / count], (row * cols + col) * 4);
      if (smooth) continue;
      const by = alpha || 1;
      const flat = [red / by, green / by, blue / by, alpha / count];
      const line = new Uint8ClampedArray((x1 - x0) * 4).map((_, i) => flat[i % 4] as number);
      for (let y = y0; y < y1; y++) data.set(line, (y * width + x0) * 4);
    }
  }
  if (!smooth) return opaque;

  const wide = new Float32Array(width * rows * 4);
  const across = blend(width, cols);
  for (let row = 0; row < rows; row++) {
    for (let x = 0; x < width; x++) mix(cells, row * cols, 1, across, x, wide, row * width + x);
  }
  const down = blend(height, rows);
  const pixel = new Float32Array(4);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      mix(wide, x, width, down, y, pixel, 0);
      const alpha = pixel[3] as number;
      const by = alpha || 1;
      data[i] = (pixel[0] as number) / by;
      data[i + 1] = (pixel[1] as number) / by;
      data[i + 2] = (pixel[2] as number) / by;
      data[i + 3] = opaque ? 255 : alpha;
    }
  }
  return opaque;
}

interface Blend {
  /** Four cells for each pixel, and how much each of them counts. */
  cells: Int32Array;
  weights: Float32Array;
}

/** Cubic B-spline between the cells along one side. */
function blend(length: number, count: number): Blend {
  const cells = new Int32Array(length * 4);
  const weights = new Float32Array(length * 4);
  for (let i = 0; i < length; i++) {
    const center = ((i + 0.5) * count) / length - 0.5;
    const first = Math.floor(center);
    const t = center - first;
    for (let k = 0; k < 4; k++) cells[i * 4 + k] = clamp(first - 1 + k, 0, count - 1);
    weights.set(
      [
        (1 - t) ** 3 / 6,
        (3 * t ** 3 - 6 * t ** 2 + 4) / 6,
        (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6,
        t ** 3 / 6,
      ],
      i * 4,
    );
  }
  return { cells, weights };
}

/** Sums four RGBA values of `from`, found at `start` plus a number of `step`s. */
function mix(
  from: Float32Array,
  start: number,
  step: number,
  { cells, weights }: Blend,
  pixel: number,
  to: Float32Array,
  target: number,
) {
  let [red, green, blue, alpha] = [0, 0, 0, 0];
  for (let k = pixel * 4; k < pixel * 4 + 4; k++) {
    const at = (start + (cells[k] as number) * step) * 4;
    const weight = weights[k] as number;
    red += (from[at] as number) * weight;
    green += (from[at + 1] as number) * weight;
    blue += (from[at + 2] as number) * weight;
    alpha += (from[at + 3] as number) * weight;
  }
  to[target * 4] = red;
  to[target * 4 + 1] = green;
  to[target * 4 + 2] = blue;
  to[target * 4 + 3] = alpha;
}
