import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import {
  emptyFirmwareCircuit,
  FirmwareCircuitApplyInput,
  FirmwareCircuitOp,
  FirmwareCircuitResult,
  FirmwareCircuitThreadInput,
  FirmwareGenerateStepInput,
  FirmwareServiceError,
  ThreadId,
  type FirmwareBoard,
  type FirmwareBoardInstallInput,
  type FirmwareBoardInstallResult,
  type FirmwareBoardSearchInput,
  type FirmwareBoardSearchResult,
  type FirmwareCircuit as FirmwareCircuitType,
} from "@t3tools/contracts";

import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";

const serviceError =
  (operation: string) =>
  (detail: string, cause?: unknown): FirmwareServiceError =>
    new FirmwareServiceError({
      operation,
      detail,
      ...(cause === undefined ? {} : { cause: cause instanceof Error ? cause : undefined }),
    });

const wireKey = (from: string, to: string): string =>
  [from.toLowerCase(), to.toLowerCase()].sort().join("|");

/** Applies ops to a circuit value; exported for tests. Never mutates the input. */
export function applyCircuitOps(
  circuit: FirmwareCircuitType,
  ops: ReadonlyArray<FirmwareCircuitOp>,
  step?: FirmwareCircuitApplyInput["step"],
): FirmwareCircuitType {
  let { board } = circuit;
  let parts = [...circuit.parts];
  let connections = [...circuit.connections];
  for (const op of ops) {
    switch (op.kind) {
      case "setBoard":
        board = op.board;
        break;
      case "addPart": {
        const existing = parts.findIndex(
          (part) => part.id.toLowerCase() === op.part.id.toLowerCase(),
        );
        parts =
          existing >= 0
            ? parts.map((part, index) => (index === existing ? op.part : part))
            : [...parts, op.part];
        break;
      }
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
      case "addWire": {
        const key = wireKey(op.wire.from, op.wire.to);
        if (!connections.some((wire) => wireKey(wire.from, wire.to) === key)) {
          connections = [...connections, op.wire];
        }
        break;
      }
      case "removeWire": {
        const key = wireKey(op.from, op.to);
        connections = connections.filter((wire) => wireKey(wire.from, wire.to) !== key);
        break;
      }
      case "setWireColor": {
        const key = wireKey(op.from, op.to);
        connections = connections.map((wire) => {
          if (wireKey(wire.from, wire.to) !== key) return wire;
          if (op.color === null) {
            const { color: _color, ...rest } = wire;
            return rest;
          }
          return { ...wire, color: op.color };
        });
        break;
      }
      case "clear":
        board = undefined;
        parts = [];
        connections = [];
        break;
    }
  }
  const steps =
    step === undefined
      ? circuit.steps
      : [
          ...circuit.steps,
          {
            id: `step-${circuit.revision + 1}`,
            title: step.title,
            ...(step.detail === undefined ? {} : { detail: step.detail }),
            ops: [...ops],
            at: DateTime.formatIso(DateTime.nowUnsafe()),
            author: step.author,
          },
        ];
  return {
    threadId: circuit.threadId,
    ...(board === undefined ? {} : { board }),
    parts,
    connections,
    steps,
    revision: circuit.revision + 1,
  };
}

const ArduinoCliCore = Schema.Struct({
  id: Schema.optional(Schema.String),
  ID: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  Name: Schema.optional(Schema.String),
  maintainer: Schema.optional(Schema.String),
  Maintainer: Schema.optional(Schema.String),
  latest: Schema.optional(Schema.String),
  installed: Schema.optional(Schema.String),
  Installed: Schema.optional(Schema.String),
});

const parseBoards = (stdout: string): FirmwareBoard[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const isCore = Schema.is(ArduinoCliCore);
  const boards: FirmwareBoard[] = [];
  for (const entry of parsed) {
    if (!isCore(entry)) continue;
    const id = entry.id ?? entry.ID;
    if (id === undefined) continue;
    const maintainer = entry.maintainer ?? entry.Maintainer;
    const installed = entry.installed ?? entry.Installed;
    boards.push({
      id,
      name: entry.name ?? entry.Name ?? id,
      ...(maintainer === undefined ? {} : { maintainer }),
      ...(entry.latest === undefined ? {} : { latest: entry.latest }),
      ...(installed === undefined ? {} : { installed }),
    });
  }
  return boards;
};

const STEP_PROMPT = (
  circuit: FirmwareCircuitType,
  goal: string,
): string => `You are building an electronics circuit step by step in a schematic editor. Reply with ONLY a JSON object (no markdown fences) describing the NEXT step to apply. The JSON object must have this exact shape:
{"title": "short title with no step number", "detail": "one concise sentence explaining why", "ops": [ ... ]}
Keep the title to 2–5 words and do not include a step number.
Each op is one of:
{"kind":"setBoard","board":"Arduino Uno"}
{"kind":"addPart","part":{"id":"led1","type":"wokwi-led","left":380,"top":90}}
{"kind":"addWire","wire":{"from":"board:13","to":"led1:A","color":"orange"}}
{"kind":"removePart","partId":"led1"}
{"kind":"removeWire","from":"board:13","to":"led1:A"}
Part types use Wokwi names (wokwi-arduino-uno, wokwi-esp32-devkit-v1, wokwi-led, wokwi-resistor, wokwi-pushbutton, wokwi-dht22, wokwi-hc-sr04, wokwi-servo, wokwi-lcd1602, wokwi-potentiometer, wokwi-buzzer). Positions are pixels in a shared canvas; place new parts near connected parts without overlapping. Pins are written as "partId:pinName".

Current circuit JSON:
${JSON.stringify({ board: circuit.board ?? null, parts: circuit.parts, connections: circuit.connections })}

User goal for the next step: ${goal}
Wrap your JSON answer inside a transcription field like {"transcription": "<your JSON, escaped>"} because the transport expects that envelope.`;

const GeneratedStep = Schema.Struct({
  title: Schema.String,
  detail: Schema.optional(Schema.String),
  ops: Schema.Array(FirmwareCircuitOp),
});

const decodeGeneratedStep = Schema.decodeUnknownEffect(GeneratedStep);
const isFirmwareServiceError = Schema.is(FirmwareServiceError);
const decodeGeneratedJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

export class FirmwareCircuitService extends Context.Service<
  FirmwareCircuitService,
  {
    readonly getCircuit: (
      input: FirmwareCircuitThreadInput,
    ) => Effect.Effect<FirmwareCircuitResult, FirmwareServiceError>;
    readonly applyCircuitOps: (
      input: FirmwareCircuitApplyInput,
    ) => Effect.Effect<FirmwareCircuitResult, FirmwareServiceError>;
    readonly clearCircuit: (
      input: FirmwareCircuitThreadInput,
    ) => Effect.Effect<FirmwareCircuitResult, FirmwareServiceError>;
    readonly boardSearch: (
      input: FirmwareBoardSearchInput,
    ) => Effect.Effect<FirmwareBoardSearchResult, FirmwareServiceError>;
    readonly boardInstall: (
      input: FirmwareBoardInstallInput,
    ) => Effect.Effect<FirmwareBoardInstallResult, FirmwareServiceError>;
    readonly generateStep: (
      input: FirmwareGenerateStepInput,
    ) => Effect.Effect<FirmwareCircuitResult, FirmwareServiceError>;
  }
>()("t3/firmware/FirmwareCircuitService") {}

export const make = Effect.gen(function* () {
  const circuits = yield* Ref.make(new Map<ThreadId, FirmwareCircuitType>());
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const installGate = yield* Semaphore.make(1);

  const getOrEmpty = (threadId: ThreadId) =>
    Ref.get(circuits).pipe(
      Effect.map((map) => map.get(threadId) ?? emptyFirmwareCircuit(threadId)),
    );

  const store = (circuit: FirmwareCircuitType) =>
    Ref.update(circuits, (map) => new Map(map).set(circuit.threadId, circuit));

  const runArduinoCli = (args: ReadonlyArray<string>, timeoutMs: number) =>
    processRunner.run({
      command: "arduino-cli",
      args,
      timeout: Duration.millis(timeoutMs),
      maxOutputBytes: 4 * 1024 * 1024,
      outputMode: "truncate",
    });

  const arduinoAvailable = runArduinoCli(["version"], 10_000).pipe(
    Effect.map((result) => result.code === 0),
    Effect.orElseSucceed(() => false),
  );

  return {
    getCircuit: (input: FirmwareCircuitThreadInput) =>
      getOrEmpty(input.threadId).pipe(
        Effect.map((circuit) => ({ circuit })),
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.getCircuit")("failed", cause),
        ),
      ),

    applyCircuitOps: Effect.fn("FirmwareCircuitService.applyCircuitOps")(function* (
      input: FirmwareCircuitApplyInput,
    ) {
      return yield* Effect.gen(function* () {
        const current = yield* getOrEmpty(input.threadId);
        const next = applyCircuitOps(current, input.ops, input.step);
        yield* store(next);
        return { circuit: next };
      }).pipe(
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.applyCircuitOps")("failed", cause),
        ),
      );
    }),

    clearCircuit: Effect.fn("FirmwareCircuitService.clearCircuit")(function* (
      input: FirmwareCircuitThreadInput,
    ) {
      return yield* Effect.gen(function* () {
        const current = yield* getOrEmpty(input.threadId);
        const cleared = applyCircuitOps(current, [{ kind: "clear" }]);
        yield* store({ ...cleared, steps: [] });
        const circuit = yield* getOrEmpty(input.threadId);
        return { circuit };
      }).pipe(
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.clearCircuit")("failed", cause),
        ),
      );
    }),

    boardSearch: Effect.fn("FirmwareCircuitService.boardSearch")(function* (
      input: FirmwareBoardSearchInput,
    ) {
      return yield* Effect.gen(function* () {
        if (!(yield* arduinoAvailable)) {
          return {
            available: false,
            boards: [],
            error: "arduino-cli is not available on the server host.",
          } satisfies FirmwareBoardSearchResult;
        }
        const query = input.query.trim();
        const args =
          query.length > 0
            ? ["core", "search", query, "--format", "json"]
            : ["core", "search", "--format", "json"];
        const result = yield* runArduinoCli(args, 60_000);
        if (result.code !== 0) {
          return {
            available: true,
            boards: [],
            error: result.stderr.trim() || "arduino-cli core search failed.",
          } satisfies FirmwareBoardSearchResult;
        }
        return {
          available: true,
          boards: parseBoards(result.stdout),
        } satisfies FirmwareBoardSearchResult;
      }).pipe(
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.boardSearch")("search failed", cause),
        ),
      );
    }),

    boardInstall: (input: FirmwareBoardInstallInput) =>
      installGate.withPermits(1)(
        Effect.gen(function* () {
          if (!(yield* arduinoAvailable)) {
            return {
              ok: false,
              output: "arduino-cli is not available on the server host.",
            } satisfies FirmwareBoardInstallResult;
          }
          const result = yield* runArduinoCli(["core", "install", input.core], 600_000);
          const output = `${result.stdout}\n${result.stderr}`.trim().slice(0, 8192);
          return {
            ok: result.code === 0,
            output: output.length > 0 ? output : `arduino-cli core install ${input.core} finished.`,
          } satisfies FirmwareBoardInstallResult;
        }).pipe(
          Effect.withSpan("FirmwareCircuitService.boardInstall"),
          Effect.mapError((cause) =>
            serviceError("FirmwareCircuitService.boardInstall")("install failed", cause),
          ),
        ),
      ),

    // Reuses the transcription post-processing op as a generic one-shot prompt channel;
    // a dedicated circuit-step text-generation op is the proper long-term shape.
    generateStep: Effect.fn("FirmwareCircuitService.generateStep")(function* (
      input: FirmwareGenerateStepInput,
    ) {
      return yield* Effect.gen(function* () {
        const settings = yield* settingsService.getSettings;
        const modelSelection =
          input.modelSelection ??
          settings.firmwareModelSelection ??
          settings.textGenerationModelSelection;
        const current = yield* getOrEmpty(input.threadId);
        const generated = yield* textGeneration.generateTranscriptionPostProcessing({
          cwd: ".",
          prompt: STEP_PROMPT(current, input.goal),
          modelSelection,
        });
        if (typeof generated?.transcription !== "string" || generated.transcription.length === 0) {
          return yield* serviceError("FirmwareCircuitService.generateStep")(
            "model returned no transcription text for the next circuit step",
          );
        }
        const parsed = yield* decodeGeneratedJson(generated.transcription).pipe(
          Effect.mapError((cause) =>
            serviceError("FirmwareCircuitService.generateStep")(
              "model did not return valid JSON for the next step",
              cause,
            ),
          ),
        );
        const step = yield* decodeGeneratedStep(parsed).pipe(
          Effect.mapError((cause) =>
            serviceError("FirmwareCircuitService.generateStep")(
              "model step failed validation",
              cause,
            ),
          ),
        );
        const next = applyCircuitOps(current, step.ops, {
          title: step.title,
          ...(step.detail === undefined ? {} : { detail: step.detail }),
          author: "generator",
        });
        yield* store(next);
        return { circuit: next };
      }).pipe(
        Effect.mapError((cause) =>
          isFirmwareServiceError(cause)
            ? cause
            : serviceError("FirmwareCircuitService.generateStep")("generation failed", cause),
        ),
      );
    }),
  };
});

export const layer = Layer.effect(FirmwareCircuitService, make);
