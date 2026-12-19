// @effect-diagnostics-next-line nodeBuiltinImport:off -- A serial monitor needs a long-lived child process with piped stdio.
import * as NodeChildProcess from "node:child_process";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- A synchronous existence probe for the Arduino IDE install prompt.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Joins host paths for the Arduino IDE install prompt.
import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import {
  emptyFirmwareCircuit,
  FirmwareCircuit,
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
  type FirmwareCommandResult,
  type FirmwareCompileInput,
  type FirmwareLibrary,
  type FirmwareLibraryInstallInput,
  type FirmwareLibraryInstallResult,
  type FirmwareLibrarySearchInput,
  type FirmwareLibrarySearchResult,
  type FirmwarePort,
  type FirmwarePortsResult,
  type FirmwareSerialStartInput,
  type FirmwareSerialStatus,
  type FirmwareSerialStatusInput,
  type FirmwareSerialStopInput,
  type FirmwareToolchainStatus,
  type FirmwareUploadInput,
} from "@t3tools/contracts";

import * as ServerConfig from "../config.ts";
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
  latest_version: Schema.optional(Schema.String),
  installed: Schema.optional(Schema.String),
  Installed: Schema.optional(Schema.String),
  installed_version: Schema.optional(Schema.String),
  releases: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        name: Schema.optional(Schema.String),
        version: Schema.optional(Schema.String),
      }),
    ),
  ),
});

const parseBoards = (stdout: string): FirmwareBoard[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  // arduino-cli 1.x returns { platforms: [...] }; older builds returned a bare array.
  const entries = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { platforms?: unknown }).platforms)
      ? (parsed as { platforms: unknown[] }).platforms
      : [];
  const isCore = Schema.is(ArduinoCliCore);
  const boards: FirmwareBoard[] = [];
  for (const entry of entries) {
    if (!isCore(entry)) continue;
    const id = entry.id ?? entry.ID;
    if (id === undefined) continue;
    const maintainer = entry.maintainer ?? entry.Maintainer;
    const installed = entry.installed ?? entry.Installed ?? entry.installed_version;
    const latest = entry.latest ?? entry.latest_version;
    const releases = entry.releases;
    const releaseName =
      latest !== undefined && releases !== undefined ? releases[latest]?.name : undefined;
    boards.push({
      id,
      name: entry.name ?? entry.Name ?? releaseName ?? id,
      ...(maintainer === undefined ? {} : { maintainer }),
      ...(latest === undefined ? {} : { latest }),
      ...(installed === undefined || installed === "" ? {} : { installed }),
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
    readonly librarySearch: (
      input: FirmwareLibrarySearchInput,
    ) => Effect.Effect<FirmwareLibrarySearchResult, FirmwareServiceError>;
    readonly libraryInstall: (
      input: FirmwareLibraryInstallInput,
    ) => Effect.Effect<FirmwareLibraryInstallResult, FirmwareServiceError>;
    readonly listPorts: () => Effect.Effect<FirmwarePortsResult, FirmwareServiceError>;
    readonly compileSketch: (
      input: FirmwareCompileInput,
    ) => Effect.Effect<FirmwareCommandResult, FirmwareServiceError>;
    readonly uploadSketch: (
      input: FirmwareUploadInput,
    ) => Effect.Effect<FirmwareCommandResult, FirmwareServiceError>;
    readonly serialStart: (
      input: FirmwareSerialStartInput,
    ) => Effect.Effect<FirmwareSerialStatus, FirmwareServiceError>;
    readonly serialStop: (
      input: FirmwareSerialStopInput,
    ) => Effect.Effect<FirmwareSerialStatus, FirmwareServiceError>;
    readonly serialStatus: (
      input: FirmwareSerialStatusInput,
    ) => Effect.Effect<FirmwareSerialStatus, FirmwareServiceError>;
    readonly toolchainStatus: () => Effect.Effect<FirmwareToolchainStatus, FirmwareServiceError>;
  }
>()("t3/firmware/FirmwareCircuitService") {}

/** Where an Arduino IDE install or its shared data/sketchbook folders usually live on each OS. */
const arduinoIdeCandidates = (): ReadonlyArray<string> => {
  const home = NodeOS.homedir();
  const localAppData = process.env["LOCALAPPDATA"] ?? NodePath.join(home, "AppData", "Local");
  return [
    NodePath.join(localAppData, "Programs", "Arduino IDE", "Arduino IDE.exe"),
    NodePath.join(localAppData, "Arduino15"),
    NodePath.join(home, "Documents", "Arduino"),
    NodePath.join(home, "Library", "Arduino15"),
    NodePath.join(home, ".arduino15"),
    NodePath.join(home, "Arduino"),
    "/Applications/Arduino IDE.app",
  ];
};

const firstExistingPath = (candidates: ReadonlyArray<string>): string | undefined =>
  candidates.find((candidate) => {
    try {
      return NodeFS.existsSync(candidate);
    } catch {
      return false;
    }
  });

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const circuits = yield* Ref.make(new Map<ThreadId, FirmwareCircuitType>());
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const installGate = yield* Semaphore.make(1);

  type SerialMonitor = {
    port: string;
    baud: number;
    proc: NodeChildProcess.ChildProcess | null;
    lines: string[];
    error?: string;
  };
  const serialMonitors = new Map<string, SerialMonitor>();
  const maxSerialLines = 400;

  const pushSerialLine = (monitor: SerialMonitor, line: string) => {
    const trimmed = line.replace(/\r$/, "");
    if (trimmed.length === 0) return;
    monitor.lines.push(trimmed.slice(0, 512));
    if (monitor.lines.length > maxSerialLines) {
      monitor.lines.splice(0, monitor.lines.length - maxSerialLines);
    }
  };

  const serialStatusOf = (monitor: SerialMonitor | undefined): FirmwareSerialStatus => ({
    running: Boolean(monitor?.proc && !monitor.proc.killed),
    ...(monitor?.port ? { port: monitor.port } : {}),
    ...(monitor?.baud ? { baud: monitor.baud } : {}),
    lines: monitor?.lines ?? [],
    ...(monitor?.error ? { error: monitor.error } : {}),
  });

  const circuitPath = (threadId: ThreadId) =>
    path.join(baseDir, "firmware", threadId, "circuit.json");

  const decodeCircuit = Schema.decodeUnknownEffect(Schema.fromJsonString(FirmwareCircuit));
  const encodeCircuit = Schema.encodeEffect(fromJsonStringPretty(FirmwareCircuit));

  const loadCircuit = (threadId: ThreadId) =>
    fs.readFileString(circuitPath(threadId)).pipe(
      Effect.flatMap(decodeCircuit),
      Effect.orElseSucceed(() => emptyFirmwareCircuit(threadId)),
    );

  const cacheCircuit = (circuit: FirmwareCircuitType) =>
    Ref.update(circuits, (map) => new Map(map).set(circuit.threadId, circuit));

  const getOrEmpty = Effect.fn("FirmwareCircuitService.getOrEmpty")(function* (threadId: ThreadId) {
    const cached = (yield* Ref.get(circuits)).get(threadId);
    if (cached !== undefined) return cached;
    const loaded = yield* loadCircuit(threadId);
    yield* cacheCircuit(loaded);
    return loaded;
  });

  const store = Effect.fn("FirmwareCircuitService.store")(function* (circuit: FirmwareCircuitType) {
    const file = circuitPath(circuit.threadId);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    const contents = yield* encodeCircuit(circuit);
    yield* fs.writeFileString(file, contents);
    yield* cacheCircuit(circuit);
  });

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

    librarySearch: Effect.fn("FirmwareCircuitService.librarySearch")(function* (
      input: FirmwareLibrarySearchInput,
    ) {
      return yield* Effect.gen(function* () {
        if (!(yield* arduinoAvailable)) {
          return {
            available: false,
            libraries: [],
            error: "arduino-cli is not available on the server host.",
          } satisfies FirmwareLibrarySearchResult;
        }
        const query = input.query.trim();
        if (query.length === 0)
          return { available: true, libraries: [] } satisfies FirmwareLibrarySearchResult;
        const result = yield* runArduinoCli(["lib", "search", query, "--format", "json"], 60_000);
        if (result.code !== 0) {
          return {
            available: true,
            libraries: [],
            error: result.stderr.trim() || "arduino-cli lib search failed.",
          } satisfies FirmwareLibrarySearchResult;
        }
        const parsed = yield* decodeGeneratedJson(result.stdout).pipe(
          Effect.orElseSucceed(() => ({})),
        );
        const libs = Array.isArray((parsed as { libraries?: unknown })?.libraries)
          ? (parsed as { libraries: unknown[] }).libraries
          : [];
        const libraries: FirmwareLibrary[] = [];
        for (const entry of libs) {
          if (!entry || typeof entry !== "object") continue;
          const e = entry as Record<string, unknown>;
          const name = typeof e["name"] === "string" ? e["name"] : undefined;
          if (!name) continue;
          const latest = e["latest"] as Record<string, unknown> | undefined;
          const author = latest?.["author"] ?? e["author"];
          const installed = e["installed_version"];
          libraries.push({
            name,
            ...(typeof author === "string" ? { author } : {}),
            ...(typeof latest?.["sentence"] === "string"
              ? { sentence: latest["sentence"] as string }
              : {}),
            ...(typeof latest?.["version"] === "string"
              ? { latest: latest["version"] as string }
              : {}),
            ...(typeof installed === "string" && installed.length > 0 ? { installed } : {}),
          });
        }
        return {
          available: true,
          libraries: libraries.slice(0, 50),
        } satisfies FirmwareLibrarySearchResult;
      }).pipe(
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.librarySearch")("search failed", cause),
        ),
      );
    }),

    libraryInstall: (input: FirmwareLibraryInstallInput) =>
      installGate.withPermits(1)(
        Effect.gen(function* () {
          if (!(yield* arduinoAvailable)) {
            return {
              ok: false,
              output: "arduino-cli is not available on the server host.",
            } satisfies FirmwareLibraryInstallResult;
          }
          const result = yield* runArduinoCli(["lib", "install", input.name], 600_000);
          const output = `${result.stdout}\n${result.stderr}`.trim().slice(0, 8192);
          return {
            ok: result.code === 0,
            output: output.length > 0 ? output : `arduino-cli lib install ${input.name} finished.`,
          } satisfies FirmwareLibraryInstallResult;
        }).pipe(
          Effect.withSpan("FirmwareCircuitService.libraryInstall"),
          Effect.mapError((cause) =>
            serviceError("FirmwareCircuitService.libraryInstall")("install failed", cause),
          ),
        ),
      ),

    listPorts: Effect.fn("FirmwareCircuitService.listPorts")(function* () {
      return yield* Effect.gen(function* () {
        if (!(yield* arduinoAvailable)) {
          return {
            available: false,
            ports: [],
            error: "arduino-cli is not available on the server host.",
          } satisfies FirmwarePortsResult;
        }
        const result = yield* runArduinoCli(["board", "list", "--format", "json"], 30_000);
        if (result.code !== 0) {
          return {
            available: true,
            ports: [],
            error: result.stderr.trim() || "arduino-cli board list failed.",
          } satisfies FirmwarePortsResult;
        }
        const parsed = yield* decodeGeneratedJson(result.stdout).pipe(
          Effect.orElseSucceed(() => ({})),
        );
        const detected = Array.isArray((parsed as { detected_ports?: unknown })?.detected_ports)
          ? (parsed as { detected_ports: unknown[] }).detected_ports
          : Array.isArray(parsed)
            ? (parsed as unknown[])
            : [];
        const ports: FirmwarePort[] = [];
        for (const entry of detected) {
          if (!entry || typeof entry !== "object") continue;
          const e = entry as Record<string, unknown>;
          const portObj = (e["port"] as Record<string, unknown> | undefined) ?? e;
          const address =
            typeof portObj["address"] === "string"
              ? portObj["address"]
              : typeof portObj["port"] === "string"
                ? portObj["port"]
                : undefined;
          if (!address) continue;
          const boards = Array.isArray(e["matching_boards"])
            ? (e["matching_boards"] as Record<string, unknown>[])
            : [];
          const board = boards[0];
          ports.push({
            address,
            ...(typeof portObj["protocol"] === "string"
              ? { protocol: portObj["protocol"] as string }
              : {}),
            ...(typeof portObj["label"] === "string" ? { label: portObj["label"] as string } : {}),
            ...(typeof board?.["name"] === "string" ? { boardName: board["name"] as string } : {}),
            ...(typeof board?.["fqbn"] === "string" ? { boardFqbn: board["fqbn"] as string } : {}),
          });
        }
        return { available: true, ports } satisfies FirmwarePortsResult;
      }).pipe(
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.listPorts")("port list failed", cause),
        ),
      );
    }),

    compileSketch: Effect.fn("FirmwareCircuitService.compileSketch")(function* (
      input: FirmwareCompileInput,
    ) {
      return yield* Effect.gen(function* () {
        if (!(yield* arduinoAvailable)) {
          return {
            ok: false,
            output: "",
            error: "arduino-cli is not available on the server host.",
          } satisfies FirmwareCommandResult;
        }
        const result = yield* runArduinoCli(
          ["compile", "--fqbn", input.fqbn, input.sketchPath],
          300_000,
        );
        const output = `${result.stdout}\n${result.stderr}`.trim().slice(0, 16384);
        return {
          ok: result.code === 0,
          output,
          ...(result.code === 0 ? {} : { error: "Compile failed." }),
        } satisfies FirmwareCommandResult;
      }).pipe(
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.compileSketch")("compile failed", cause),
        ),
      );
    }),

    uploadSketch: Effect.fn("FirmwareCircuitService.uploadSketch")(function* (
      input: FirmwareUploadInput,
    ) {
      return yield* Effect.gen(function* () {
        if (!(yield* arduinoAvailable)) {
          return {
            ok: false,
            output: "",
            error: "arduino-cli is not available on the server host.",
          } satisfies FirmwareCommandResult;
        }
        const result = yield* runArduinoCli(
          ["upload", "-p", input.port, "--fqbn", input.fqbn, input.sketchPath],
          300_000,
        );
        const output = `${result.stdout}\n${result.stderr}`.trim().slice(0, 16384);
        return {
          ok: result.code === 0,
          output,
          ...(result.code === 0 ? {} : { error: "Upload failed." }),
        } satisfies FirmwareCommandResult;
      }).pipe(
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.uploadSketch")("upload failed", cause),
        ),
      );
    }),

    serialStart: Effect.fn("FirmwareCircuitService.serialStart")(function* (
      input: FirmwareSerialStartInput,
    ) {
      return yield* Effect.sync(() => {
        const existing = serialMonitors.get(input.port);
        if (existing?.proc && !existing.proc.killed) {
          return serialStatusOf(existing);
        }
        const monitor: SerialMonitor = {
          port: input.port,
          baud: input.baud,
          proc: null,
          lines: [],
        };
        serialMonitors.set(input.port, monitor);
        try {
          const proc = NodeChildProcess.spawn(
            "arduino-cli",
            ["monitor", "-p", input.port, "--config", `baudrate=${input.baud},dtr=off,rts=off`],
            { stdio: ["pipe", "pipe", "pipe"] },
          );
          monitor.proc = proc;
          proc.stdout?.on("data", (d: Buffer) => {
            for (const line of d.toString("utf8").split(/\n/)) pushSerialLine(monitor, line);
          });
          proc.stderr?.on("data", (d: Buffer) => {
            for (const line of d.toString("utf8").split(/\n/))
              pushSerialLine(monitor, line ? `[err] ${line}` : line);
          });
          proc.on("close", (code) => {
            monitor.proc = null;
            pushSerialLine(
              monitor,
              `[Serial disconnected${code == null ? "" : ` (exit ${code})`}]`,
            );
          });
          proc.on("error", (err) => {
            monitor.proc = null;
            monitor.error = err.message;
            pushSerialLine(monitor, `[Error] ${err.message}`);
          });
          pushSerialLine(monitor, `[Connected to ${input.port} @ ${input.baud}]`);
        } catch (err) {
          monitor.error = err instanceof Error ? err.message : String(err);
          pushSerialLine(monitor, `[Error] ${monitor.error}`);
        }
        return serialStatusOf(monitor);
      }).pipe(
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.serialStart")("serial start failed", cause),
        ),
      );
    }),

    serialStop: Effect.fn("FirmwareCircuitService.serialStop")(function* (
      input: FirmwareSerialStopInput,
    ) {
      return yield* Effect.sync(() => {
        const targets = input.port
          ? ([serialMonitors.get(input.port)].filter(Boolean) as SerialMonitor[])
          : [...serialMonitors.values()];
        for (const monitor of targets) {
          if (monitor.proc && !monitor.proc.killed) {
            monitor.proc.kill();
            monitor.proc = null;
            pushSerialLine(monitor, "[Serial disconnected]");
          }
        }
        const monitor = input.port
          ? serialMonitors.get(input.port)
          : [...serialMonitors.values()].at(-1);
        return serialStatusOf(monitor);
      }).pipe(
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.serialStop")("serial stop failed", cause),
        ),
      );
    }),

    serialStatus: Effect.fn("FirmwareCircuitService.serialStatus")(function* (
      input: FirmwareSerialStatusInput,
    ) {
      return yield* Effect.sync(() => {
        const monitor = input.port
          ? serialMonitors.get(input.port)
          : [...serialMonitors.values()].at(-1);
        return serialStatusOf(monitor);
      }).pipe(
        Effect.mapError((cause) =>
          serviceError("FirmwareCircuitService.serialStatus")("serial status failed", cause),
        ),
      );
    }),

    toolchainStatus: Effect.fn("FirmwareCircuitService.toolchainStatus")(function* () {
      const available = yield* arduinoAvailable;
      const idePath = firstExistingPath(arduinoIdeCandidates());
      return {
        arduinoCliAvailable: available,
        arduinoIdeDetected: idePath !== undefined,
        ...(idePath === undefined ? {} : { arduinoIdePath: idePath }),
      } satisfies FirmwareToolchainStatus;
    }),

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
