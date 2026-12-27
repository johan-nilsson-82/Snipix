import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import type { Rect } from "../core/types";
import { type Pixels, pack, unpack } from "./images";

/** Typed access to the native side; nothing else in the UI calls `invoke`. */
export interface Capabilities {
  os: string;
  wayland: boolean;
  globalShortcut: boolean;
  cursor: boolean;
  verified: boolean;
  note: string | null;
}

export interface Settings {
  shortcut: string;
  delaySeconds: number;
  includeCursor: boolean;
  onboarded: boolean;
  saveDir: string | null;
}

export type CaptureMode = "region" | "display";
export type CaptureAction = "edit" | "copy" | "save";

export function errorMessage(error: unknown): string {
  if (typeof error === "object" && error && "message" in error) return String(error.message);
  return String(error);
}

export const api = {
  capabilities: () => invoke<Capabilities>("capabilities"),
  settings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("set_settings", { settings }),
  startupError: () => invoke<unknown>("startup_error"),
  startCapture: (mode: CaptureMode) => invoke("start_capture", { mode }),
  async takeCapture(): Promise<Pixels | null> {
    const buffer = await invoke<ArrayBuffer>("take_capture");
    return buffer.byteLength ? unpack(buffer) : null;
  },
  copyImage: (pixels: Pixels) => invoke("copy_image", pack(pixels)),
  pasteImage: async () => unpack(await invoke<ArrayBuffer>("paste_image")),
  saveImage: (pixels: Pixels) => invoke<string | null>("save_image", pack(pixels)),
  setUnsaved: (unsaved: boolean) => invoke("set_unsaved", { unsaved }),
  quit: () => invoke("quit"),
};

/** Only valid inside an overlay window; Rust identifies it by its label. */
export const overlayApi = {
  frame: async () => unpack(await invoke<ArrayBuffer>("overlay_frame")),
  ready: () => invoke("overlay_ready"),
  focus: () => invoke("overlay_focus"),
  finish: (rect: Rect, action: CaptureAction) => invoke("finish_capture", { rect, action }),
  cancel: () => invoke("cancel_capture"),
  /** Tell the other displays that the selection now lives on this one. */
  claim: (label: string) => emit("overlay-claimed", label),
};

/** Subscribe for the lifetime of a React effect. */
export function on<T>(event: string, handler: (payload: T) => void): () => void {
  const stop = listen<T>(event, (e) => handler(e.payload));
  return () => void stop.then((unlisten) => unlisten());
}
