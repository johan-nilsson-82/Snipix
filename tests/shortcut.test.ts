import { expect, test } from "bun:test";
import { acceleratorFrom, displayShortcut } from "../src/ui/shortcut";

const press = (key: string, code: string, modifiers = {}) =>
  acceleratorFrom({
    key,
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  });

test("records physical keys with modifiers", () => {
  expect(press("!", "Digit1", { ctrlKey: true, shiftKey: true })).toBe("Control+Shift+1");
  expect(press("s", "KeyS", { altKey: true })).toBe("Alt+S");
  expect(press("PrintScreen", "PrintScreen")).toBe("PrintScreen");
});

test("rejects keys that would block typing", () => {
  expect(press("a", "KeyA", { shiftKey: true })).toBeNull();
  expect(press("Shift", "ShiftLeft", { shiftKey: true })).toBeNull();
});

test("shows the names used on each system", () => {
  expect(displayShortcut("CommandOrControl+Shift+1", "windows")).toBe("Ctrl+Shift+1");
  expect(displayShortcut("CommandOrControl+Shift+1", "macos")).toBe("Cmd+Shift+1");
});
