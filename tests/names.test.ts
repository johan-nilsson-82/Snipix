import { expect, test } from "bun:test";
import { fileTitle, stampOf } from "../src/core/names";

test("a title is the file name, and only Snipix's own date is recognized", () => {
  expect(fileTitle("C:\\Bilder\\image12 2026-12-28 22.30.05.png")).toBe(
    "image12 2026-12-28 22.30.05",
  );
  expect(fileTitle("/p/Login v1.2.png")).toBe("Login v1.2");
  expect(stampOf("image12 2026-12-28 22.30.05")).toBe("2026-12-28 22.30.05");
  expect(stampOf("image12")).toBe("");
  expect(stampOf("Login 2026-12-28 22.30.05")).toBe("");
});
