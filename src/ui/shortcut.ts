const MODIFIER_KEYS = ["Control", "Shift", "Alt", "Meta", "AltGraph"];

type Keys = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** The accelerator for a key press, or null if it cannot be a global shortcut. */
export function acceleratorFrom(e: Keys): string | null {
  if (MODIFIER_KEYS.includes(e.key)) return null;
  const isFunction = /^F\d+$/.test(e.code) || e.code === "PrintScreen";
  // Without Ctrl, Alt or Cmd the shortcut would swallow normal typing.
  if (!isFunction && !e.ctrlKey && !e.altKey && !e.metaKey) return null;
  const parts = [
    e.ctrlKey && "Control",
    e.metaKey && "Super",
    e.altKey && "Alt",
    e.shiftKey && "Shift",
    e.code.replace(/^(Key|Digit)(?=.$)/, ""),
  ];
  return parts.filter(Boolean).join("+");
}

export const displayShortcut = (shortcut: string, os: string) =>
  shortcut
    .replace("CommandOrControl", os === "macos" ? "Cmd" : "Ctrl")
    .replace("Control", "Ctrl")
    .replace("Super", os === "macos" ? "Cmd" : "Win");
