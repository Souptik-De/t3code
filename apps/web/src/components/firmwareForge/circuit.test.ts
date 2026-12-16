import { describe, expect, it } from "vite-plus/test";
import { ThreadId, type FirmwareCircuit } from "@t3tools/contracts";

import {
  computeBounds,
  computeLayout,
  fitTransform,
  getPartSize,
  parseCircuit,
  resolveWireColor,
  routeWire,
  wireOverrideKey,
} from "./circuit";
import { circuitAtStep, stepTitleForDisplay } from "./stepHistory";
import { SAMPLE_CIRCUITS } from "./sampleData";

describe("FirmwareForge circuit pipeline", () => {
  it("keeps generated step pills concise when model titles include their own number", () => {
    expect(stepTitleForDisplay("Step 3: Wire the LED circuit")).toBe("Wire the LED circuit");
    expect(stepTitleForDisplay("Add LED and resistor")).toBe("Add LED and resistor");
  });

  it("replays a selected build step and keeps the final circuit available", () => {
    const circuit: FirmwareCircuit = {
      threadId: ThreadId.make("thread-history"),
      parts: [
        { id: "board", type: "wokwi-arduino-uno" },
        { id: "led", type: "wokwi-led" },
      ],
      connections: [{ from: "board:13", to: "led:A" }],
      steps: [
        {
          id: "step-1",
          title: "Add board",
          ops: [{ kind: "addPart", part: { id: "board", type: "wokwi-arduino-uno" } }],
          at: "2026-01-01T00:00:00.000Z",
          author: "agent",
        },
        {
          id: "step-2",
          title: "Add LED and wire",
          ops: [
            { kind: "addPart", part: { id: "led", type: "wokwi-led" } },
            { kind: "addWire", wire: { from: "board:13", to: "led:A" } },
          ],
          at: "2026-01-01T00:00:01.000Z",
          author: "agent",
        },
      ],
      revision: 2,
    };
    expect(circuitAtStep(circuit, 0)).toMatchObject({
      parts: [{ id: "board" }],
      connections: [],
    });
    expect(circuitAtStep(circuit, null)).toMatchObject({
      parts: [{ id: "board" }, { id: "led" }],
      connections: [{ from: "board:13", to: "led:A" }],
    });
  });

  it("parses the sample schematics with every wire attached to a part", () => {
    for (const sample of SAMPLE_CIRCUITS) {
      const parsed = parseCircuit(sample.circuit);
      expect(parsed.parseError).toBeNull();
      expect(parsed.issues).toEqual([]);
      expect(parsed.parts).toHaveLength(sample.circuit.parts.length);
      expect(parsed.connections).toHaveLength(sample.circuit.connections.length);
      expect(parsed.layout).toBe("provided");
    }
  });

  it("drops invalid parts and wires with readable issues instead of throwing", () => {
    const parsed = parseCircuit({
      parts: [
        { id: "board", type: "wokwi-arduino-uno" },
        { id: "board", type: "wokwi-led" },
        { id: "led", type: "wokwi-led" },
      ],
      connections: [
        ["board:13", "led:A", "red"],
        ["board:13", "led:A", "red"],
        ["board:13", "missing:1", "black"],
        ["led:A", "led:A", "black"],
      ],
    });
    expect(parsed.parts.map((part) => part.id)).toEqual(["board", "led"]);
    expect(parsed.connections).toHaveLength(1);
    // Duplicate part, duplicate wire, missing part, self-wire, and the auto-layout note.
    expect(parsed.issues.map((issue) => issue.message)).toHaveLength(5);
    expect(parseCircuit(null).parseError).not.toBeNull();
  });

  it("falls back to a non-overlapping auto layout when coordinates collide", () => {
    const parts = [
      { id: "board", type: "wokwi-arduino-uno", left: 0, top: 0 },
      { id: "led", type: "wokwi-led", left: 0, top: 0 },
      { id: "sensor", type: "wokwi-dht22", left: 0, top: 0 },
    ];
    const laidOut = computeLayout(parts, [
      { from: "board:13", to: "led:A" },
      { from: "board:D4", to: "sensor:SDA" },
    ]);
    expect(laidOut.layout).toBe("auto");
    for (const [index, part] of laidOut.parts.entries()) {
      for (const other of laidOut.parts.slice(index + 1)) {
        const size = getPartSize(part.type);
        const otherSize = getPartSize(other.type);
        const overlaps =
          (part.left ?? 0) < (other.left ?? 0) + otherSize.w &&
          (other.left ?? 0) < (part.left ?? 0) + size.w &&
          (part.top ?? 0) < (other.top ?? 0) + otherSize.h &&
          (other.top ?? 0) < (part.top ?? 0) + size.h;
        expect(overlaps).toBe(false);
      }
    }
  });

  it("routes orthogonal wires between pins and fits a diagram into the view", () => {
    const wire = routeWire(
      { x: 10, y: 20 },
      { x: 200, y: 140 },
      { x: 0, y: 0 },
      { x: 220, y: 160 },
      2,
    );
    expect(wire.path).toMatch(/^M 10 20 L /);
    expect(wire.path).toMatch(/L 200 140$/);
    expect(wire.label.x).toBeGreaterThan(0);
    expect(wireOverrideKey("board:13", "led:A")).toBe(wireOverrideKey("led:A", "board:13"));
    expect(resolveWireColor("red", 0)).toBe("#ff4444");

    const bounds = computeBounds([{ id: "board", type: "wokwi-arduino-uno", left: 0, top: 0 }]);
    const transform = fitTransform(bounds, 400, 300);
    expect(transform.zoom).toBeGreaterThan(0);
    expect(transform.panX).toBeGreaterThanOrEqual(0);
    expect(fitTransform(bounds, 0, 0)).toEqual({ zoom: 1, panX: 0, panY: 0 });
  });
});
