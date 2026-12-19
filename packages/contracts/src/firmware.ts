import { Schema } from "effect";

import { ThreadId } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

const Id = Schema.String.check(Schema.isNonEmpty()).check(Schema.isMaxLength(128));
const ShortText = Schema.String.check(Schema.isMaxLength(512));
const Coordinate = Schema.Number.check(Schema.isFinite());

export const FirmwarePart = Schema.Struct({
  id: Id,
  type: Id,
  left: Schema.optional(Coordinate),
  top: Schema.optional(Coordinate),
  rotate: Schema.optional(Coordinate),
  attrs: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
export type FirmwarePart = typeof FirmwarePart.Type;

export const FirmwareWire = Schema.Struct({
  from: Id,
  to: Id,
  color: Schema.optional(ShortText),
});
export type FirmwareWire = typeof FirmwareWire.Type;

/** One mutation an agent or the user applies to a circuit; a step bundles ops with narration. */
export const FirmwareCircuitOp = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("setBoard"), board: ShortText }),
  Schema.Struct({ kind: Schema.Literal("addPart"), part: FirmwarePart }),
  Schema.Struct({ kind: Schema.Literal("removePart"), partId: Id }),
  Schema.Struct({
    kind: Schema.Literal("movePart"),
    partId: Id,
    left: Coordinate,
    top: Coordinate,
  }),
  Schema.Struct({ kind: Schema.Literal("addWire"), wire: FirmwareWire }),
  Schema.Struct({ kind: Schema.Literal("removeWire"), from: Id, to: Id }),
  Schema.Struct({
    kind: Schema.Literal("setWireColor"),
    from: Id,
    to: Id,
    color: Schema.NullOr(ShortText),
  }),
  Schema.Struct({ kind: Schema.Literal("clear") }),
]);
export type FirmwareCircuitOp = typeof FirmwareCircuitOp.Type;

export const FirmwareStep = Schema.Struct({
  id: Id,
  title: ShortText,
  detail: Schema.optional(ShortText),
  /** The operations make this step selectable and replayable in the schematic. */
  ops: Schema.Array(FirmwareCircuitOp).check(Schema.isMaxLength(64)),
  /** ISO timestamp the step was applied. */
  at: ShortText,
  author: Schema.Literals(["agent", "user", "generator"]),
});
export type FirmwareStep = typeof FirmwareStep.Type;

export const FirmwareCircuit = Schema.Struct({
  threadId: ThreadId,
  board: Schema.optional(ShortText),
  parts: Schema.Array(FirmwarePart),
  connections: Schema.Array(FirmwareWire),
  steps: Schema.Array(FirmwareStep),
  /** Monotonic revision; clients refetch when it changes. */
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type FirmwareCircuit = typeof FirmwareCircuit.Type;

export const emptyFirmwareCircuit = (threadId: ThreadId): FirmwareCircuit => ({
  threadId,
  parts: [],
  connections: [],
  steps: [],
  revision: 0,
});

export const FirmwareCircuitApplyInput = Schema.Struct({
  environmentId: Schema.optional(Schema.String),
  threadId: ThreadId,
  ops: Schema.Array(FirmwareCircuitOp).check(Schema.isMaxLength(64)),
  step: Schema.optional(
    Schema.Struct({
      title: ShortText,
      detail: Schema.optional(ShortText),
      author: Schema.Literals(["agent", "user", "generator"]),
    }),
  ),
});
export type FirmwareCircuitApplyInput = typeof FirmwareCircuitApplyInput.Type;

export const FirmwareCircuitThreadInput = Schema.Struct({
  environmentId: Schema.optional(Schema.String),
  threadId: ThreadId,
});
export type FirmwareCircuitThreadInput = typeof FirmwareCircuitThreadInput.Type;

export const FirmwareCircuitResult = Schema.Struct({ circuit: FirmwareCircuit });
export type FirmwareCircuitResult = typeof FirmwareCircuitResult.Type;

export const FirmwareBoardSearchInput = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(256)),
});
export type FirmwareBoardSearchInput = typeof FirmwareBoardSearchInput.Type;

export const FirmwareBoard = Schema.Struct({
  id: Id,
  name: ShortText,
  maintainer: Schema.optional(ShortText),
  latest: Schema.optional(ShortText),
  installed: Schema.optional(ShortText),
});
export type FirmwareBoard = typeof FirmwareBoard.Type;

export const FirmwareBoardSearchResult = Schema.Struct({
  /** False when arduino-cli is not available on the server host. */
  available: Schema.Boolean,
  boards: Schema.Array(FirmwareBoard),
  error: Schema.optional(ShortText),
});
export type FirmwareBoardSearchResult = typeof FirmwareBoardSearchResult.Type;

export const FirmwareBoardInstallInput = Schema.Struct({
  core: Id,
});
export type FirmwareBoardInstallInput = typeof FirmwareBoardInstallInput.Type;

export const FirmwareBoardInstallResult = Schema.Struct({
  ok: Schema.Boolean,
  output: Schema.String.check(Schema.isMaxLength(8192)),
});
export type FirmwareBoardInstallResult = typeof FirmwareBoardInstallResult.Type;

export const FirmwareGenerateStepInput = Schema.Struct({
  threadId: ThreadId,
  /** What the user wants built next, in their words. */
  goal: Schema.String.check(Schema.isNonEmpty()).check(Schema.isMaxLength(2000)),
  /** Per-call model choice; absent falls back to the firmware/text-generation settings model. */
  modelSelection: Schema.optional(ModelSelection),
});
export type FirmwareGenerateStepInput = typeof FirmwareGenerateStepInput.Type;

export class FirmwareServiceError extends Schema.TaggedError<FirmwareServiceError>()(
  "FirmwareServiceError",
  {
    operation: Schema.String,
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Firmware service failed in ${this.operation}: ${this.detail}`;
  }
}
export const FirmwareLibrarySearchInput = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(256)),
});
export type FirmwareLibrarySearchInput = typeof FirmwareLibrarySearchInput.Type;

export const FirmwareLibrary = Schema.Struct({
  name: Id,
  author: Schema.optional(ShortText),
  sentence: Schema.optional(ShortText),
  latest: Schema.optional(ShortText),
  installed: Schema.optional(ShortText),
});
export type FirmwareLibrary = typeof FirmwareLibrary.Type;

export const FirmwareLibrarySearchResult = Schema.Struct({
  available: Schema.Boolean,
  libraries: Schema.Array(FirmwareLibrary),
  error: Schema.optional(ShortText),
});
export type FirmwareLibrarySearchResult = typeof FirmwareLibrarySearchResult.Type;

export const FirmwareLibraryInstallInput = Schema.Struct({
  name: Id,
});
export type FirmwareLibraryInstallInput = typeof FirmwareLibraryInstallInput.Type;

export const FirmwareLibraryInstallResult = Schema.Struct({
  ok: Schema.Boolean,
  output: Schema.String.check(Schema.isMaxLength(8192)),
});
export type FirmwareLibraryInstallResult = typeof FirmwareLibraryInstallResult.Type;

export const FirmwareLibraryInstallZipInput = Schema.Struct({
  fileName: Schema.String.check(Schema.isNonEmpty()).check(Schema.isMaxLength(256)),
  /** Base64-encoded .zip archive (capped at 11 MiB of base64 text). */
  zipBase64: Schema.String.check(Schema.isNonEmpty()).check(Schema.isMaxLength(11_534_336)),
});
export type FirmwareLibraryInstallZipInput = typeof FirmwareLibraryInstallZipInput.Type;

export const FirmwareIdeImportInput = Schema.Struct({});
export type FirmwareIdeImportInput = typeof FirmwareIdeImportInput.Type;

export const FirmwareIdeImportResult = Schema.Struct({
  detected: Schema.Boolean,
  idePath: Schema.optional(ShortText),
  dataDir: Schema.optional(ShortText),
  sketchbookDir: Schema.optional(ShortText),
  importedBoardManagerUrls: Schema.Array(ShortText),
  /** Libraries copied from the IDE sketchbook into arduino-cli's user libraries folder. */
  importedLibraries: Schema.optional(Schema.Array(ShortText)),
  /** Libraries already visible to arduino-cli because it shares the IDE sketchbook. */
  sharedLibrariesDir: Schema.optional(ShortText),
});
export type FirmwareIdeImportResult = typeof FirmwareIdeImportResult.Type;

export const FirmwarePort = Schema.Struct({
  address: ShortText,
  protocol: Schema.optional(ShortText),
  label: Schema.optional(ShortText),
  boardName: Schema.optional(ShortText),
  boardFqbn: Schema.optional(ShortText),
});
export type FirmwarePort = typeof FirmwarePort.Type;

export const FirmwarePortsResult = Schema.Struct({
  available: Schema.Boolean,
  ports: Schema.Array(FirmwarePort),
  error: Schema.optional(ShortText),
});
export type FirmwarePortsResult = typeof FirmwarePortsResult.Type;

export const FirmwareCompileInput = Schema.Struct({
  fqbn: ShortText,
  sketchPath: ShortText,
});
export type FirmwareCompileInput = typeof FirmwareCompileInput.Type;

export const FirmwareUploadInput = Schema.Struct({
  fqbn: ShortText,
  sketchPath: ShortText,
  port: ShortText,
});
export type FirmwareUploadInput = typeof FirmwareUploadInput.Type;

export const FirmwareCommandResult = Schema.Struct({
  ok: Schema.Boolean,
  output: Schema.String.check(Schema.isMaxLength(16384)),
  error: Schema.optional(ShortText),
});
export type FirmwareCommandResult = typeof FirmwareCommandResult.Type;

export const FirmwareSerialStartInput = Schema.Struct({
  port: ShortText,
  baud: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type FirmwareSerialStartInput = typeof FirmwareSerialStartInput.Type;

export const FirmwareSerialStopInput = Schema.Struct({
  port: Schema.optional(ShortText),
});
export type FirmwareSerialStopInput = typeof FirmwareSerialStopInput.Type;

export const FirmwareSerialStatusInput = Schema.Struct({
  port: Schema.optional(ShortText),
});
export type FirmwareSerialStatusInput = typeof FirmwareSerialStatusInput.Type;

export const FirmwareSerialStatus = Schema.Struct({
  running: Schema.Boolean,
  port: Schema.optional(ShortText),
  baud: Schema.optional(Schema.Int),
  lines: Schema.Array(ShortText),
  error: Schema.optional(ShortText),
});
export type FirmwareSerialStatus = typeof FirmwareSerialStatus.Type;

export const FirmwareToolchainStatus = Schema.Struct({
  /** True when arduino-cli answers on the server host. */
  arduinoCliAvailable: Schema.Boolean,
  /** True when an Arduino IDE install or its data/sketchbook folders were found. */
  arduinoIdeDetected: Schema.Boolean,
  /** The IDE path that was found, for the install prompt. */
  arduinoIdePath: Schema.optional(ShortText),
});
export type FirmwareToolchainStatus = typeof FirmwareToolchainStatus.Type;
