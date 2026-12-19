// @effect-diagnostics-next-line nodeBuiltinImport:off -- checks the temp .zip file during arduino-cli execution and after cleanup
import * as NodeFS from "node:fs";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import { emptyFirmwareCircuit, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { ChildProcessSpawner } from "effect/process";
import { describe, expect, it } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as FirmwareCircuitService from "./FirmwareCircuitService.ts";
import {
  decodeZipBase64,
  extractBoardManagerUrlsFromPreferences,
  layer as firmwareCircuitServiceLayer,
  parseConfiguredBoardManagerUrls,
  sanitizeZipFileName,
} from "./FirmwareCircuitService.ts";

const { applyCircuitOps } = FirmwareCircuitService;

const threadId = ThreadId.make("thread-1");

const serviceLayer = (baseDir: string) =>
  FirmwareCircuitService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        ServerConfig.layerTest(process.cwd(), baseDir).pipe(Layer.provide(NodeServices.layer)),
        Layer.mock(ProcessRunner.ProcessRunner)({}),
        Layer.mock(ServerSettings.ServerSettingsService)({}),
        Layer.mock(TextGeneration.TextGeneration)({}),
      ),
    ),
  );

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

effectIt.layer(NodeServices.layer)("FirmwareCircuitService persistence", (it) => {
  it.effect("survives a fresh service instance on the same base dir", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-firmware-circuit-test-" });

      const first = yield* Effect.provide(
        FirmwareCircuitService.FirmwareCircuitService,
        serviceLayer(baseDir),
      );
      const applied = yield* first.applyCircuitOps({
        threadId,
        ops: [
          { kind: "setBoard", board: "Arduino Uno" },
          { kind: "addPart", part: { id: "led1", type: "wokwi-led", left: 10, top: 20 } },
        ],
        step: { title: "Add LED", author: "agent" },
      });

      const file = path.join(baseDir, "firmware", threadId, "circuit.json");
      const contents = yield* fs.readFileString(file);
      expect(contents).toContain('\n  "threadId"');

      const second = yield* Effect.provide(
        FirmwareCircuitService.FirmwareCircuitService,
        serviceLayer(baseDir),
      );
      expect((yield* second.getCircuit({ threadId })).circuit).toEqual(applied.circuit);

      const cleared = yield* second.clearCircuit({ threadId });
      const third = yield* Effect.provide(
        FirmwareCircuitService.FirmwareCircuitService,
        serviceLayer(baseDir),
      );
      expect((yield* third.getCircuit({ threadId })).circuit).toEqual(cleared.circuit);
    }),
  );

  it.effect("starts from an empty circuit when the stored file is corrupt", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-firmware-circuit-test-" });
      const file = path.join(baseDir, "firmware", threadId, "circuit.json");
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(file, "{ this is not JSON");

      const service = yield* Effect.provide(
        FirmwareCircuitService.FirmwareCircuitService,
        serviceLayer(baseDir),
      );
      expect((yield* service.getCircuit({ threadId })).circuit).toEqual(
        emptyFirmwareCircuit(threadId),
      );
    }),
  );
});

describe("firmware Arduino import helpers", () => {
  it("sanitizes zip filenames and preserves .zip extension", () => {
    expect(sanitizeZipFileName("../../evil/My Lib@1.zip")).toBe("My_Lib_1.zip");
    expect(sanitizeZipFileName("sensor-pack")).toBe("sensor-pack.zip");
  });

  it("decodes valid base64 payloads and rejects invalid ones", () => {
    const decoded = decodeZipBase64(Buffer.from("PK\x03\x04test").toString("base64"));
    expect(decoded).not.toBeNull();
    expect(Buffer.from(decoded!).toString("utf8")).toBe("PK\x03\x04test");
    expect(
      decodeZipBase64("data:application/zip;base64," + Buffer.from("zip").toString("base64")),
    ).not.toBeNull();
    expect(decodeZipBase64("not-valid-base64!")).toBeNull();
  });

  it("extracts board_manager.additional_urls from preferences.txt and config dump", () => {
    const prefs = [
      "board=uno",
      "board_manager.additional_urls=https://example.com/a.json, https://example.com/b.json ,https://example.com/a.json",
    ].join("\n");
    expect(extractBoardManagerUrlsFromPreferences(prefs)).toEqual([
      "https://example.com/a.json",
      "https://example.com/b.json",
    ]);

    const configured = parseConfiguredBoardManagerUrls(
      JSON.stringify({
        config: { board_manager: { additional_urls: ["https://example.com/a.json"] } },
      }),
    );
    expect([...configured]).toEqual(["https://example.com/a.json"]);
  });

  effectIt.effect(
    "writes a temp .zip for libraryInstallZip, passes it to arduino-cli, and deletes it",
    () =>
      Effect.gen(function* () {
        const calls: Array<{
          command: string;
          args: ReadonlyArray<string>;
          exists: boolean;
          content?: string;
        }> = [];
        const fakeProcessRunner = Layer.succeed(ProcessRunner.ProcessRunner, {
          run: (input) =>
            Effect.sync(() => {
              const zipIdx = input.args.indexOf("--zip-path");
              const zipPath = zipIdx >= 0 ? input.args[zipIdx + 1] : undefined;
              calls.push({
                command: input.command,
                args: input.args,
                exists: zipPath ? NodeFS.existsSync(zipPath) : false,
                ...(zipPath && NodeFS.existsSync(zipPath)
                  ? { content: NodeFS.readFileSync(zipPath, "utf8") }
                  : {}),
              });
              if (input.args[0] === "version") {
                return {
                  stdout: "arduino-cli Version: 1.0.0",
                  stderr: "",
                  code: ChildProcessSpawner.ExitCode(0),
                  timedOut: false,
                  truncated: false,
                  stdoutTruncated: false,
                  stderrTruncated: false,
                  stdoutInvalidUtf8: false,
                  stderrInvalidUtf8: false,
                };
              }
              return {
                stdout: "Library installed",
                stderr: "",
                code: ChildProcessSpawner.ExitCode(0),
                timedOut: false,
                truncated: false,
                stdoutTruncated: false,
                stderrTruncated: false,
                stdoutInvalidUtf8: false,
                stderrInvalidUtf8: false,
              };
            }),
        });

        const testLayer = firmwareCircuitServiceLayer.pipe(
          Layer.provide(NodeServices.layer),
          Layer.provide(
            ServerConfig.layerTest(process.cwd(), "firmware-test").pipe(
              Layer.provide(NodeServices.layer),
            ),
          ),
          Layer.provide(fakeProcessRunner),
          Layer.provide(
            Layer.succeed(ServerSettings.ServerSettingsService, {
              getSettings: Effect.succeed({}),
            } as unknown as ServerSettings.ServerSettingsService["Service"]),
          ),
          Layer.provide(
            Layer.succeed(
              TextGeneration.TextGeneration,
              {} as TextGeneration.TextGeneration["Service"],
            ),
          ),
        );

        const payload = Buffer.from("PK-fake-zip").toString("base64");
        const result = yield* Effect.gen(function* () {
          const service = yield* FirmwareCircuitService.FirmwareCircuitService;
          return yield* service.libraryInstallZip({ fileName: "../MyLib.zip", zipBase64: payload });
        }).pipe(Effect.provide(testLayer));

        expect(result).toEqual({ ok: true, output: "Library installed" });
        const installCall = calls.find((call) => call.args[0] === "lib");
        expect(installCall).toBeDefined();
        expect(installCall?.command).toBe("arduino-cli");
        expect(installCall?.args.slice(0, 3)).toEqual(["lib", "install", "--zip-path"]);
        expect(installCall?.exists).toBe(true);
        expect(installCall?.content).toBe("PK-fake-zip");
        const zipPath = installCall?.args[3];
        expect(zipPath && NodeFS.existsSync(zipPath)).toBe(false);
      }),
  );
});
