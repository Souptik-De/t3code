import type { FirmwareCircuit, FirmwareCircuitOp } from "@t3tools/contracts";

export function circuitAtStep(
  circuit: FirmwareCircuit,
  stepIndex: number | null,
): Pick<FirmwareCircuit, "board" | "parts" | "connections"> {
  if (stepIndex === null) return circuit;
  let board: string | undefined;
  let parts: FirmwareCircuit["parts"] = [];
  let connections: FirmwareCircuit["connections"] = [];
  for (const step of circuit.steps.slice(0, stepIndex + 1)) {
    for (const op of step.ops as readonly FirmwareCircuitOp[]) {
      switch (op.kind) {
        case "setBoard":
          board = op.board;
          break;
        case "addPart":
          parts = [
            ...parts.filter((part) => part.id.toLowerCase() !== op.part.id.toLowerCase()),
            op.part,
          ];
          break;
        case "removePart":
          parts = parts.filter((part) => part.id.toLowerCase() !== op.partId.toLowerCase());
          connections = connections.filter(
            (wire) =>
              wire.from.split(":")[0]?.toLowerCase() !== op.partId.toLowerCase() &&
              wire.to.split(":")[0]?.toLowerCase() !== op.partId.toLowerCase(),
          );
          break;
        case "movePart":
          parts = parts.map((part) =>
            part.id.toLowerCase() === op.partId.toLowerCase()
              ? { ...part, left: op.left, top: op.top }
              : part,
          );
          break;
        case "addWire":
          connections = [
            ...connections.filter(
              (wire) =>
                !(
                  (wire.from.toLowerCase() === op.wire.from.toLowerCase() &&
                    wire.to.toLowerCase() === op.wire.to.toLowerCase()) ||
                  (wire.from.toLowerCase() === op.wire.to.toLowerCase() &&
                    wire.to.toLowerCase() === op.wire.from.toLowerCase())
                ),
            ),
            op.wire,
          ];
          break;
        case "removeWire":
          connections = connections.filter(
            (wire) =>
              !(
                (wire.from.toLowerCase() === op.from.toLowerCase() &&
                  wire.to.toLowerCase() === op.to.toLowerCase()) ||
                (wire.from.toLowerCase() === op.to.toLowerCase() &&
                  wire.to.toLowerCase() === op.from.toLowerCase())
              ),
          );
          break;
        case "setWireColor":
          connections = connections.map((wire) => {
            const matches =
              (wire.from.toLowerCase() === op.from.toLowerCase() &&
                wire.to.toLowerCase() === op.to.toLowerCase()) ||
              (wire.from.toLowerCase() === op.to.toLowerCase() &&
                wire.to.toLowerCase() === op.from.toLowerCase());
            if (!matches) return wire;
            if (op.color === null) {
              const { color: _color, ...rest } = wire;
              return rest;
            }
            return { ...wire, color: op.color };
          });
          break;
        case "clear":
          board = undefined;
          parts = [];
          connections = [];
          break;
      }
    }
  }
  return { ...(board === undefined ? {} : { board }), parts, connections };
}

export const stepTitleForDisplay = (title: string): string =>
  title.replace(/^step\s+\d+\s*[:.)-]\s*/i, "").trim() || title;
