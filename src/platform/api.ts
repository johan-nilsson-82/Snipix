import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import type { Word } from "../core/layout";
import type { Point, Rect } from "../core/types";
import { type Pixels, pack, unpack } from "./images";

/** Typed access to the native side; nothing else in the UI calls `invoke`. */
export interface Capabilities {
  os: string;
  wayland: boolean;
  globalShortcut: boolean;
  cursor: boolean;
  video: boolean;
  verified: boolean;
  note: string | null;
}

export interface Settings {
  shortcut: string;
  /** Opens the box where it was the last time. */
  sameShortcut: string;
  videoShortcut: string;
  /** Saves the whole display without showing anything, for games. */
  gameShortcut: string;
  delaySeconds: number;
  includeCursor: boolean;
  onboarded: boolean;
  /** Null means the default folder, Pictures/Snipix. */
  saveDir: string | null;
  /** Fine-tune the selection instead of saving on mouse release. */
  adjustSelection: boolean;
  autostart: boolean;
  /** Never in the taskbar or the Dock, also while the window is open. */
  trayOnly: boolean;
}

export interface SavedCapture {
  kind: "image" | "video" | "text";
  name: string;
  path: string;
  modified: number;
  /** When it was taken, in milliseconds; saving changes does not alter this. */
  created: number;
}

/** A language text can be read in. */
export interface TextLanguage {
  tag: string;
  name: string;
}

export type CaptureMode = "region" | "same" | "display" | "video";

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
  /** Without a path the image gets the next free number. Returns its path. */
  saveImage: (pixels: Pixels) => invoke<string>("save_image", pack(pixels)),
  saveImageAs: (pixels: Pixels) => invoke<string | null>("save_image_as", pack(pixels)),
  saveFolder: () => invoke<string>("get_save_folder"),
  /** All captures in the save folder, newest first. */
  listCaptures: () => invoke<SavedCapture[]>("list_captures"),
  thumbnail: async (name: string) =>
    unpack(await invoke<ArrayBuffer>("capture_thumbnail", { name })),
  openCapture: async (name: string) => unpack(await invoke<ArrayBuffer>("open_capture", { name })),
  /** Address a video element can play. */
  videoSource: async (name: string) => convertFileSrc(await invoke<string>("video_file", { name })),
  copyFile: (name: string) => invoke("copy_file", { name }),
  showInFolder: (name: string) => invoke("show_in_folder", { name }),
  /** Milliseconds since the recording started. */
  recordingTime: () => invoke<number>("recording_time"),
  stopRecording: () => invoke("stop_recording"),
  /** Moves them to the Recycle Bin unless it is for good; list the captures afterwards to see what is gone. */
  deleteCaptures: (names: string[], forGood: boolean) =>
    invoke("delete_captures", { names, forGood }),
  /** The new name has no extension. Returns the new path. */
  renameCapture: (name: string, title: string) => invoke<string>("rename_capture", { name, title }),
  /** Best guess first; empty where text cannot be read. */
  textLanguages: () => invoke<TextLanguage[]>("text_languages"),
  /** Every word with its place, once for each time the picture was read. */
  readText: (pixels: Pixels, language: string) =>
    invoke<Word[][]>("read_text", pack(pixels), { headers: { language } }),
  /** Without a name the text gets the next free number. Returns its path. */
  saveText: (text: string, name?: string) => invoke<string>("save_text", { text, name }),
  openText: (name: string) => invoke<string>("open_text", { name }),
  copyText: (text: string) => invoke("copy_text", { text }),
  chooseFolder: () => invoke<string | null>("choose_folder"),
  setUnsaved: (unsaved: boolean) => invoke("set_unsaved", { unsaved }),
  quit: () => invoke("quit"),
};

/** The program of a window. Texts are empty if they are not known. */
export type Source = { name: string; file: string; title: string };
export type Targets = { rects: Rect[]; source: Source };

/** Only valid inside an overlay window; Rust identifies it by its label. */
export const overlayApi = {
  /** What happens with the selection; null once the capture has ended. */
  mode: () => invoke<CaptureMode | null>("overlay_mode"),
  /** For the "same" mode: whether the box belongs here, and where it was. */
  lastArea: () => invoke<{ here: boolean; area: Rect | null }>("overlay_last_area"),
  frame: async () => unpack(await invoke<ArrayBuffer>("overlay_frame")),
  ready: () => invoke("overlay_ready"),
  focus: () => invoke("overlay_focus"),
  /** The window at a pixel and its nested parts there, from large to small. */
  targets: (at: Point) => invoke<Targets | null>("overlay_targets", { x: at.x, y: at.y }),
  finish: (rect: Rect) => invoke("finish_capture", { rect }),
  cancel: () => invoke("cancel_capture"),
  /** Tell the other displays that the selection now lives on this one. */
  claim: (label: string) => emit("overlay-claimed", label),
};

/** Subscribe for the lifetime of a React effect. */
export function on<T>(event: string, handler: (payload: T) => void): () => void {
  const stop = listen<T>(event, (e) => handler(e.payload));
  return () => void stop.then((unlisten) => unlisten());
}
