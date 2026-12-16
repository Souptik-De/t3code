import { emptyFirmwareCircuit, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { applyCircuitOps } from "./FirmwareCircuitService.ts";

const threadId = ThreadId.make("thread-1");

describe("applyCircuitOps", () => {
  it("builds a circuit step by step and records narration", () => {
    const empty = emptyFirmwareCircuit(threadId);
    const step1 = applyCircuitOps(
      empty,
      [
        { kind: "setBoard", board: "Arduino Uno" },
        { kind: "addPart", part: { id: "board", type: "wokwi-arduino-uno", left: 40, top: 60 } },
      ],
      { title: "Add the board", author: "agent" },
    );
    expect(step1.board).toBe("Arduino Uno");
    expect(step1.revision).toBe(1);
    expect(step1.steps).toHaveLength(1);
    expect(step1.steps[0]).toMatchObject({ title: "Add the board", author: "agent" });

    const step2 = applyCircuitOps(
      step1,
      [
        { kind: "addPart", part: { id: "led1", type: "wokwi-led", left: 380, top: 90 } },
        { kind: "addWire", wire: { from: "board:13", to: "led1:A", color: "orange" } },
        { kind: "addWire", wire: { from: "led1:A", to: "board:13" } },
      ],
      {
        title: "Wire the LED to pin 13",
        detail: "Through pin 13 so the sketch can blink it.",
        author: "agent",
      },
    );
    expect(step2.parts).toHaveLength(2);
    // Reverse duplicate wire is deduped direction-independently.
    expect(step2.connections).toHaveLength(1);
    expect(step2.steps).toHaveLength(2);
    expect(step2.steps[1]?.ops).toEqual([
      { kind: "addPart", part: { id: "led1", type: "wokwi-led", left: 380, top: 90 } },
      { kind: "addWire", wire: { from: "board:13", to: "led1:A", color: "orange" } },
      { kind: "addWire", wire: { from: "led1:A", to: "board:13" } },
    ]);
    expect(step2.revision).toBe(2);

    const moved = applyCircuitOps(step2, [
      { kind: "movePart", partId: "led1", left: 420, top: 120 },
    ]);
    expect(moved.parts.find((part) => part.id === "led1")).toMatchObject({ left: 420, top: 120 });
    expect(moved.steps).toHaveLength(2);

    const recolored = applyCircuitOps(step2, [
      { kind: "setWireColor", from: "board:13", to: "led1:A", color: "#ff5252" },
    ]);
    expect(recolored.connections[0]?.color).toBe("#ff5252");
    const reset = applyCircuitOps(recolored, [
      { kind: "setWireColor", from: "led1:A", to: "board:13", color: null },
    ]);
    expect(reset.connections[0]).not.toHaveProperty("color");

    const removed = applyCircuitOps(reset, [{ kind: "removePart", partId: "led1" }]);
    expect(removed.parts).toHaveLength(1);
    expect(removed.connections).toHaveLength(0);

    const cleared = applyCircuitOps(removed, [{ kind: "clear" }]);
    expect(cleared).toMatchObject({ parts: [], connections: [] });
    expect(cleared.board).toBeUndefined();
  });

  it("replaces a part in place when the id already exists", () => {
    const circuit = applyCircuitOps(emptyFirmwareCircuit(threadId), [
      { kind: "addPart", part: { id: "sensor", type: "wokwi-dht22", left: 10, top: 10 } },
      { kind: "addPart", part: { id: "sensor", type: "wokwi-dht22", left: 99, top: 10 } },
    ]);
    expect(circuit.parts).toHaveLength(1);
    expect(circuit.parts[0]?.left).toBe(99);
  });
});
