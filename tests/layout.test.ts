import { describe, expect, test } from "bun:test";
import { arrange, combine, fromText, isTable, toText, type Word } from "../src/core/layout";

/** Words of 10 px wide letters, 14 px high. `parts` are texts with their x position. */
let line = 0;
function row(y: number, ...parts: [x: number, text: string][]): Word[] {
  line += 1;
  return parts.flatMap(([start, text]) => {
    let x = start;
    return text.split(" ").map((word) => {
      const found = { text: word, line, x, y, width: word.length * 10, height: 14 };
      x += found.width + 5;
      return found;
    });
  });
}
/** Ends at `x`, like numbers in a column. */
const before = (x: number, text: string): [number, string] => [x - text.length * 10, text];

describe("tables", () => {
  test("columns line up, whichever side they are aligned to", () => {
    const words = [
      ...row(0, [0, "Item"], before(300, "Count"), before(400, "Price")),
      ...row(30, [0, "Blue paint"], before(300, "2"), before(400, "120,50")),
      ...row(60, [0, "Nail"], before(300, "1500"), before(400, "0,10")),
    ];
    expect(arrange(words)).toEqual([
      ["Item", "Count", "Price"],
      ["Blue paint", "2", "120,50"],
      ["Nail", "1500", "0,10"],
    ]);
    expect(isTable(arrange(words))).toBe(true);
  });

  test("an empty cell stays empty", () => {
    const words = [
      ...row(0, [0, "Anna"], [200, "Sales"], [400, "Lund"]),
      ...row(30, [0, "Bo"], [400, "Ystad"]),
      ...row(60, [0, "Eva"], [200, "IT"], [400, "Kiruna"]),
    ];
    expect(arrange(words)[1]).toEqual(["Bo", "", "Ystad"]);
  });

  test("a title across the columns stays in one cell", () => {
    const words = [
      ...row(0, [0, "Everything we sold during the year"]),
      ...row(40, [0, "North"], [150, "10"], [250, "20"]),
      ...row(70, [0, "South"], [150, "30"], [250, "40"]),
    ];
    expect(arrange(words)[0]).toEqual(["Everything we sold during the year", "", ""]);
  });

  test("cells that the recognizer saw as separate lines are one row", () => {
    const words = [
      ...row(0, [0, "Name:"]),
      ...row(30, [0, "City:"]),
      ...row(1, [150, "Erik"]),
      ...row(29, [150, "Umeå"]),
    ];
    expect(toText(arrange(words))).toBe("Name:\tErik\nCity:\tUmeå");
  });

  test("borders read as characters are left out", () => {
    const words = [
      ...row(0, [0, "a"], [40, "|"], [100, "b"]),
      ...row(30, [0, "c"], [40, "|"], [100, "d"]),
    ];
    expect(toText(arrange(words))).toBe("a\tb\nc\td");
  });
});

describe("text", () => {
  test("stays text, with its paragraphs", () => {
    const words = [
      ...row(0, [0, "This is the first line"]),
      ...row(20, [0, "and this the second"]),
      ...row(40, [0, "one of it."]),
      ...row(80, [0, "Bye"]),
    ];
    const grid = arrange(words);
    expect(isTable(grid)).toBe(false);
    expect(toText(grid)).toBe("This is the first line\nand this the second\none of it.\n\nBye");
  });

  test("indents become tabs", () => {
    const words = [
      ...row(0, [0, "if (a) {"]),
      ...row(20, [40, "for (b) {"]),
      ...row(40, [80, "c();"]),
      ...row(60, [40, "done"]),
    ];
    expect(toText(arrange(words))).toBe("if (a) {\n\tfor (b) {\n\t\tc();\n\tdone");
  });

  test("centered lines have no indent", () => {
    const words = [
      ...row(0, [60, "Welcome"]),
      ...row(20, [20, "to the summer party"]),
      ...row(40, [100, "all"]),
      ...row(60, [0, "of you and your family"]),
    ];
    expect(toText(arrange(words))).not.toContain("\t");
  });

  test("text in two columns is read one column at a time", () => {
    const left = ["one two three four", "five six seven eight", "a b c d e", "f g h i j"];
    const right = ["k l m n o", "p q r s t", "nine ten eleven twelve", "u v x y z"];
    const words = left.flatMap((text, i) => row(i * 20, [0, text], [400, right[i] as string]));
    expect(toText(arrange(words)).split("\n")).toEqual([...left, ...right]);
  });

  test("nothing gives nothing", () => {
    expect(arrange([])).toEqual([]);
    expect(arrange(combine([[], []]))).toEqual([]);
  });
});

test("other readings only add what the first one lost", () => {
  const first = row(0, [0, "Total"], [200, "5400"]);
  const second = row(0, [0, "Tota1"], [150, "1"], [200, "54,00"]);
  const texts = combine([first, second]).map((w) => w.text);
  expect(texts.sort()).toEqual(["1", "54,00", "Total"]);
  const other = row(0, [0, "Total"], [200, "9900"]);
  expect(combine([first, other]).map((w) => w.text)).toEqual(["Total", "5400"]);
});

test("tab-separated text and cells convert both ways", () => {
  expect(fromText("a\tb\tc\n\td")).toEqual([
    ["a", "b", "c"],
    ["", "d", ""],
  ]);
  expect(toText(fromText("a\tb\tc\n\td"))).toBe("a\tb\tc\n\td");
});
