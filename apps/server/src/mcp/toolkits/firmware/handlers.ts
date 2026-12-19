import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as FirmwareCircuitService from "../../../firmware/FirmwareCircuitService.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { FirmwareToolkit } from "./tools.ts";

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const schematicHtml = (circuit: import("@t3tools/contracts").FirmwareCircuit): string => {
  const positions = new Map(
    circuit.parts.map((part, index) => [
      part.id.toLowerCase(),
      {
        x: part.left ?? 120 + (index % 4) * 210,
        y: part.top ?? 150 + Math.floor(index / 4) * 150,
      },
    ]),
  );
  const wires = circuit.connections
    .map((wire) => {
      const from = positions.get(wire.from.split(":")[0]?.toLowerCase() ?? "");
      const to = positions.get(wire.to.split(":")[0]?.toLowerCase() ?? "");
      if (!from || !to) return "";
      return `<path d="M ${from.x + 70} ${from.y + 38} C ${from.x + 110} ${from.y + 38}, ${to.x - 35} ${to.y + 38}, ${to.x} ${to.y + 38}" fill="none" stroke="${escapeHtml(wire.color ?? "#38bdf8")}" stroke-width="4"/><text x="${(from.x + to.x) / 2}" y="${(from.y + to.y) / 2 + 30}" class="pin">${escapeHtml(wire.from)} ↔ ${escapeHtml(wire.to)}</text>`;
    })
    .join("");
  const parts = circuit.parts
    .map((part) => {
      const point = positions.get(part.id.toLowerCase())!;
      return `<g transform="translate(${point.x} ${point.y})"><rect width="150" height="76" rx="12" class="part"/><text x="12" y="29" class="type">${escapeHtml(part.type)}</text><text x="12" y="55" class="id">${escapeHtml(part.id)}</text></g>`;
    })
    .join("");
  const board = circuit.board ? `<p class="board">Board: ${escapeHtml(circuit.board)}</p>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;padding:20px;background:#10141b;color:#eef2f7;font:14px system-ui,sans-serif}.board{margin:0 0 12px;color:#a8b5c7}svg{width:100%;height:auto;min-height:380px;background:#171d27;border:1px solid #303b4b;border-radius:12px}.part{fill:#202a38;stroke:#687a92;stroke-width:2}.type{font-size:12px;fill:#bfcee0}.id{font:12px monospace;fill:#fff}.pin{font:10px monospace;fill:#aebbd0}</style></head><body>${board}<svg viewBox="0 0 1000 600" role="img" aria-label="Circuit schematic">${wires}${parts}</svg></body></html>`;
};

const callerThreadId = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Firmware circuit tools act on the calling thread; no thread caller is present.",
    });
  }
  return scope.thread.threadId;
});

const handlers = {
  firmware_circuit_get: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const threadId = yield* callerThreadId;
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.getCircuit({ threadId });
    }),
  ),
  firmware_circuit_show: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(
        scope,
        "firmware_circuit_show",
      );
      const circuits = yield* FirmwareCircuitService.FirmwareCircuitService;
      const circuit = yield* circuits.getCircuit({ threadId: thread.threadId });
      const renderer = yield* HtmlRender.HtmlRender;
      const htmlRender = yield* renderer
        .publish({
          html: schematicHtml(circuit.circuit),
          threadId: thread.threadId,
          title: input.title,
          height: 460,
          localImages: false,
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      return {
        htmlRender,
        message:
          "The schematic is shown inline in this chat. The FirmwareForge panel contains the editable Wokwi view and step history.",
      };
    }),
  ),
  firmware_circuit_apply: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callerThreadId;
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.applyCircuitOps({
        threadId,
        ops: input.ops,
        step: {
          title: input.title,
          ...(input.detail === undefined ? {} : { detail: input.detail }),
          author: "agent",
        },
      });
    }),
  ),
  firmware_circuit_clear: McpToolAccess.actsAsCaller(() =>
    Effect.gen(function* () {
      const threadId = yield* callerThreadId;
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.clearCircuit({ threadId });
    }),
  ),
  firmware_board_search: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.boardSearch(input);
    }),
  ),
  firmware_board_install: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.boardInstall(input);
    }),
  ),
  firmware_library_search: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.librarySearch(input);
    }),
  ),
  firmware_library_install: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.libraryInstall(input);
    }),
  ),
  firmware_library_install_zip: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.libraryInstallZip(input);
    }),
  ),
  firmware_ide_import: McpToolAccess.writesEnvironment(() =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.ideImport();
    }),
  ),
  firmware_ports_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.listPorts();
    }),
  ),
  firmware_compile: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.compileSketch(input);
    }),
  ),
  firmware_upload: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.uploadSketch(input);
    }),
  ),
  firmware_serial_start: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.serialStart(input);
    }),
  ),
  firmware_serial_stop: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.serialStop(input);
    }),
  ),
  firmware_serial_status: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const service = yield* FirmwareCircuitService.FirmwareCircuitService;
      return yield* service.serialStatus(input);
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof FirmwareToolkit.tools>;

export const layer = McpToolAccess.toLayer(FirmwareToolkit, handlers);
