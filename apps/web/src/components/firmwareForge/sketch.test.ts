import { describe, expect, it } from "vite-plus/test";

import {
  highlightSketch,
  isSketchFile,
  sketchFileRelativePath,
  sketchFolderAbsolutePath,
} from "./sketch";

const kinds = (line: ReadonlyArray<{ kind: string; text: string }>) =>
  line.map((token) => [token.kind, token.text]);

describe("sketch file helpers", () => {
  it("recognizes Arduino sketch sources and ignores others", () => {
    expect(isSketchFile("firmware.ino")).toBe(true);
    expect(isSketchFile("Sensor.H")).toBe(true);
    expect(isSketchFile("notes.txt")).toBe(false);
    expect(sketchFileRelativePath("sensor.h")).toBe("firmware/sensor.h");
  });

  it("builds a host path for the sketch folder", () => {
    expect(sketchFolderAbsolutePath("C:\\work")).toBe("C:\\work\\firmware");
  });
});

describe("highlightSketch", () => {
  it("marks comments, types, numbers and functions", () => {
    const [comment, code] = highlightSketch("// setup\nint x = 1;\nvoid setup() {}");
    expect(kinds(comment!)).toEqual([["comment", "// setup"]]);
    expect(kinds(code!)).toEqual([
      ["type", "int"],
      ["plain", " x = "],
      ["number", "1"],
      ["plain", ";"],
    ]);
  });

  it("keeps strings whole, including escapes", () => {
    const [line] = highlightSketch('Serial.println("a \\"b\\" c");');
    expect(kinds(line!)).toContainEqual(["string", '"a \\"b\\" c"']);
  });

  it("carries block comments across lines", () => {
    const lines = highlightSketch("/* one\ntwo */ int y;");
    expect(kinds(lines[0]!)).toEqual([["comment", "/* one"]]);
    expect(kinds(lines[1]!)[0]).toEqual(["comment", "two */"]);
  });

  it("treats a directive line as preprocessor with a trailing comment", () => {
    const [line] = highlightSketch("#include <Servo.h> // servo");
    expect(kinds(line!)).toEqual([
      ["preprocessor", "#include <Servo.h> "],
      ["comment", "// servo"],
    ]);
  });

  it("marks known Arduino keywords and call names", () => {
    const [line] = highlightSketch("if (digitalRead(2) == HIGH) {}");
    expect(kinds(line!)).toContainEqual(["keyword", "if"]);
    expect(kinds(line!)).toContainEqual(["function", "digitalRead"]);
    expect(kinds(line!)).toContainEqual(["keyword", "HIGH"]);
  });
});
