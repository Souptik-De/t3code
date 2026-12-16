import {
  FirmwareBoardInstallInput,
  FirmwareBoardInstallResult,
  FirmwareBoardSearchInput,
  FirmwareBoardSearchResult,
  FirmwareCircuitOp,
  FirmwareCircuitResult,
  FirmwareServiceError,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as FirmwareCircuitService from "../../../firmware/FirmwareCircuitService.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: Schema.Union([FirmwareServiceError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    FirmwareCircuitService.FirmwareCircuitService,
  ],
};

const FirmwareCircuitGetTool = Tool.make("firmware_circuit_get", {
  ...shared,
  description:
    "Read this thread's FirmwareForge circuit: board, parts, wires, build steps (including each step's operations), and revision. Use firmware_circuit_apply repeatedly to build in meaningful stages, then call firmware_circuit_show when a visual schematic belongs in the chat.",
  success: FirmwareCircuitResult,
})
  .annotate(Tool.Title, "Get thread circuit")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const FirmwareCircuitApplyTool = Tool.make("firmware_circuit_apply", {
  ...shared,
  description:
    "Apply one incremental build step to this thread's circuit. Call this repeatedly for meaningful milestones (board, components, then wiring) so the user can select intermediate and final states in the FirmwareForge panel. Each call title is required; use detail for a concise rationale. Ops are applied in order; positions are canvas pixels (place parts near connected parts, no overlap). Part types are Wokwi names (wokwi-arduino-uno, wokwi-esp32-devkit-v1, wokwi-led, wokwi-resistor, wokwi-pushbutton, wokwi-dht22, wokwi-hc-sr04, wokwi-servo, wokwi-lcd1602, wokwi-potentiometer, wokwi-buzzer). Pins are 'partId:pinName'.",
  parameters: Schema.Struct({
    title: Schema.String.check(Schema.isNonEmpty()).check(Schema.isMaxLength(512)),
    detail: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
    ops: Schema.Array(FirmwareCircuitOp).check(Schema.isMaxLength(64)),
  }),
  success: FirmwareCircuitResult,
})
  .annotate(Tool.Title, "Apply circuit build step")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const FirmwareCircuitClearTool = Tool.make("firmware_circuit_clear", {
  ...shared,
  description:
    "Clear this thread's circuit and its build-step history. Use when starting a new circuit design from scratch.",
  success: FirmwareCircuitResult,
})
  .annotate(Tool.Title, "Clear thread circuit")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const FirmwareBoardSearchTool = Tool.make("firmware_board_search", {
  ...shared,
  description:
    "Search Arduino board platform cores installed/available through arduino-cli on the server host. Returns available:false when arduino-cli is not installed there; say so instead of guessing boards.",
  parameters: FirmwareBoardSearchInput,
  success: FirmwareBoardSearchResult,
})
  .annotate(Tool.Title, "Search board platforms")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const FirmwareBoardInstallTool = Tool.make("firmware_board_install", {
  ...shared,
  description:
    "Install or update an Arduino board platform core (e.g. esp32:esp32) through arduino-cli on the server host. Runs serially and can take minutes; the result output is truncated.",
  parameters: FirmwareBoardInstallInput,
  success: FirmwareBoardInstallResult,
})
  .annotate(Tool.Title, "Install board platform")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const FirmwareCircuitShowTool = Tool.make("firmware_circuit_show", {
  failure: Schema.Union([FirmwareServiceError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    FirmwareCircuitService.FirmwareCircuitService,
    HtmlRender.HtmlRender,
  ],
  description:
    "Render this thread's current circuit schematic inline in the chat. Use after building or when the user asks to see the circuit. The FirmwareForge side panel also shows the live editable Wokwi view and clickable build steps.",
  parameters: Schema.Struct({ title: Schema.String.check(Schema.isMaxLength(80)) }),
  success: Schema.Struct({
    htmlRender: Schema.Struct({
      attachmentId: Schema.String,
      title: Schema.String,
      height: Schema.Number,
      heights: Schema.optional(Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]))),
    }),
    message: Schema.String,
  }),
})
  .annotate(Tool.Title, "Show circuit schematic")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const FirmwareToolkit = Toolkit.make(
  FirmwareCircuitGetTool,
  FirmwareCircuitApplyTool,
  FirmwareCircuitClearTool,
  FirmwareCircuitShowTool,
  FirmwareBoardSearchTool,
  FirmwareBoardInstallTool,
);
