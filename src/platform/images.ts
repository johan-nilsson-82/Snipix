import type { Context, ImageSource } from "../core/render";

/** Source pixels of every image in use, kept outside the undoable document. */
export const images = new Map<string, ImageSource>();

export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

export function createCanvas(width: number, height: number): [HTMLCanvasElement, Context] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This image is too large to open.");
  return [canvas, ctx];
}

/** Wire format shared with Rust: width, height (u32 LE), then RGBA rows. */
export function unpack(buffer: ArrayBuffer): Pixels {
  const header = new DataView(buffer);
  return {
    width: header.getUint32(0, true),
    height: header.getUint32(4, true),
    data: new Uint8ClampedArray(buffer, 8),
  };
}

export function pack({ width, height, data }: Pixels): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(8 + data.length);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, width, true);
  header.setUint32(4, height, true);
  bytes.set(data, 8);
  return bytes;
}

export function paint(canvas: HTMLCanvasElement, pixels: Pixels) {
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  canvas
    .getContext("2d")
    ?.putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
}

export function fromPixels(pixels: Pixels): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  paint(canvas, pixels);
  return canvas;
}

export async function fromFile(file: Blob): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This file is not an image Snipix can open.");
  }
  const [canvas, ctx] = createCanvas(bitmap.width, bitmap.height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}
