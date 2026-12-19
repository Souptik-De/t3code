import {
  FirmwareBoardInstallInput,
  FirmwareBoardInstallResult,
  FirmwareBoardSearchInput,
  FirmwareBoardSearchResult,
  FirmwareCommandResult,
  FirmwareCompileInput,
  FirmwareCircuitOp,
  FirmwareCircuitResult,
  FirmwareIdeImportResult,
  FirmwareLibraryInstallInput,
  FirmwareLibraryInstallResult,
  FirmwareLibraryInstallZipInput,
  FirmwareLibrarySearchInput,
  FirmwareLibrarySearchResult,
  FirmwarePortsResult,
  FirmwareSerialStartInput,
  FirmwareSerialStatus,
  FirmwareSerialStatusInput,
  FirmwareSerialStopInput,
  FirmwareServiceError,
  FirmwareUploadInput,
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

const FirmwareLibrarySearchTool = Tool.make("firmware_library_search", {
  ...shared,
  description:
    "Search Arduino libraries through arduino-cli on the server host. Returns available:false when arduino-cli is not installed there; say so instead of guessing libraries.",
  parameters: FirmwareLibrarySearchInput,
  success: FirmwareLibrarySearchResult,
})
  .annotate(Tool.Title, "Search Arduino libraries")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const FirmwareLibraryInstallTool = Tool.make("firmware_library_install", {
  ...shared,
  description:
    "Install an Arduino library through arduino-cli on the server host. Runs serially and can take minutes; the result output is truncated.",
  parameters: FirmwareLibraryInstallInput,
  success: FirmwareLibraryInstallResult,
})
  .annotate(Tool.Title, "Install Arduino library")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const FirmwareLibraryInstallZipTool = Tool.make("firmware_library_install_zip", {
  ...shared,
  description:
    "Install an Arduino library from a base64-encoded .zip archive through arduino-cli on the server host. Writes the archive to a temp file, runs `arduino-cli lib install --zip-path`, removes the temp file, and returns truncated output.",
  parameters: FirmwareLibraryInstallZipInput,
  success: FirmwareLibraryInstallResult,
})
  .annotate(Tool.Title, "Install Arduino library from .zip")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const FirmwareIdeImportTool = Tool.make("firmware_ide_import", {
  ...shared,
  description:
    "Detect an Arduino IDE installation and its shared data/sketchbook folders on the server host, read board_manager.additional_urls from preferences.txt when present, and add any missing URLs to arduino-cli config. Returns detected paths and newly imported URLs.",
  success: FirmwareIdeImportResult,
})
  .annotate(Tool.Title, "Import from Arduino IDE")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const FirmwarePortsListTool = Tool.make("firmware_ports_list", {
  ...shared,
  description:
    "List connected serial/board ports detected by arduino-cli on the server host. Use before compile/upload or serial monitor. Returns available:false when arduino-cli is not installed there.",
  success: FirmwarePortsResult,
})
  .annotate(Tool.Title, "List board ports")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const FirmwareCompileTool = Tool.make("firmware_compile", {
  ...shared,
  description:
    "Compile an Arduino sketch with arduino-cli on the server host. Pass the sketch path (folder or .ino file) and the board FQBN (e.g. arduino:avr:uno). Returns compiler output; does not upload.",
  parameters: FirmwareCompileInput,
  success: FirmwareCommandResult,
})
  .annotate(Tool.Title, "Compile Arduino sketch")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

const FirmwareUploadTool = Tool.make("firmware_upload", {
  ...shared,
  description:
    "Upload a compiled Arduino sketch to a connected board with arduino-cli on the server host. Requires a real board port, FQBN, and sketch path. Fails honestly when arduino-cli or the device is unavailable.",
  parameters: FirmwareUploadInput,
  success: FirmwareCommandResult,
})
  .annotate(Tool.Title, "Upload Arduino sketch")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

const FirmwareSerialStartTool = Tool.make("firmware_serial_start", {
  ...shared,
  description:
    "Start a real serial monitor for a connected board port using arduino-cli monitor on the server host. Output is buffered and readable via firmware_serial_status. Fails honestly when the port or arduino-cli is unavailable.",
  parameters: FirmwareSerialStartInput,
  success: FirmwareSerialStatus,
})
  .annotate(Tool.Title, "Start serial monitor")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

const FirmwareSerialStopTool = Tool.make("firmware_serial_stop", {
  ...shared,
  description:
    "Stop a running serial monitor started by firmware_serial_start. Omit port to stop the most recent monitor.",
  parameters: FirmwareSerialStopInput,
  success: FirmwareSerialStatus,
})
  .annotate(Tool.Title, "Stop serial monitor")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const FirmwareSerialStatusTool = Tool.make("firmware_serial_status", {
  ...shared,
  description:
    "Read buffered serial monitor output and status for a port started by firmware_serial_start. Returns real captured lines only; no sample output.",
  parameters: FirmwareSerialStatusInput,
  success: FirmwareSerialStatus,
})
  .annotate(Tool.Title, "Read serial monitor")
  .annotate(Tool.Readonly, true)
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
  FirmwareLibrarySearchTool,
  FirmwareLibraryInstallTool,
  FirmwareLibraryInstallZipTool,
  FirmwareIdeImportTool,
  FirmwarePortsListTool,
  FirmwareCompileTool,
  FirmwareUploadTool,
  FirmwareSerialStartTool,
  FirmwareSerialStopTool,
  FirmwareSerialStatusTool,
);
