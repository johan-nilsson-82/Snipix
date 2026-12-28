import { expect, test } from "bun:test";
import { fileTitle, shortTitle } from "../src/core/names";

test("only the date that Snipix added is left out", () => {
  const path = "C:\\Bilder\\image12 2026-12-28 22.30.05.png";
  expect(fileTitle(path)).toBe("image12 2026-12-28 22.30.05");
  expect(shortTitle(path)).toBe("image12");
  expect(shortTitle("/p/video3 2026-01-02 03.04.05.mp4")).toBe("video3");
  expect(shortTitle("image12.png")).toBe("image12");
  expect(shortTitle("Login v1.2 2026-12-28 22.30.05.png")).toBe("Login v1.2 2026-12-28 22.30.05");
  expect(shortTitle("image12 2026-12-28.png")).toBe("image12 2026-12-28");
});
