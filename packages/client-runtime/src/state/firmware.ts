import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "./runtime.ts";

export function createFirmwareEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { environmentId: string }) => environmentId,
  };
  return {
    // Agent steps land server-side; poll only while a reader is mounted.
    circuit: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:firmware:circuit",
      tag: WS_METHODS.firmwareGetCircuit,
      staleTimeMs: 1500,
      idleTtlMs: 0,
      refreshIntervalMs: 1500,
    }),
    applyOps: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:apply-ops",
      tag: WS_METHODS.firmwareApplyCircuitOps,
      scheduler,
      concurrency,
    }),
    clearCircuit: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:clear-circuit",
      tag: WS_METHODS.firmwareClearCircuit,
      scheduler,
      concurrency,
    }),
    boardSearch: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:board-search",
      tag: WS_METHODS.firmwareBoardSearch,
    }),
    boardInstall: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:board-install",
      tag: WS_METHODS.firmwareBoardInstall,
      scheduler,
      concurrency,
    }),
    generateStep: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:generate-step",
      tag: WS_METHODS.firmwareGenerateStep,
      scheduler,
      concurrency,
    }),
    librarySearch: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:library-search",
      tag: WS_METHODS.firmwareLibrarySearch,
    }),
    libraryInstall: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:library-install",
      tag: WS_METHODS.firmwareLibraryInstall,
      scheduler,
      concurrency,
    }),
    libraryInstallZip: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:library-install-zip",
      tag: WS_METHODS.firmwareLibraryInstallZip,
      scheduler,
      concurrency,
    }),
    ideImport: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:ide-import",
      tag: WS_METHODS.firmwareIdeImport,
      scheduler,
      concurrency,
    }),
    portsList: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:ports-list",
      tag: WS_METHODS.firmwarePortsList,
    }),
    compileSketch: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:compile",
      tag: WS_METHODS.firmwareCompile,
      scheduler,
      concurrency,
    }),
    uploadSketch: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:upload",
      tag: WS_METHODS.firmwareUpload,
      scheduler,
      concurrency,
    }),
    serialStart: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:serial-start",
      tag: WS_METHODS.firmwareSerialStart,
      scheduler,
      concurrency,
    }),
    serialStop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:serial-stop",
      tag: WS_METHODS.firmwareSerialStop,
      scheduler,
      concurrency,
    }),
    serialStatus: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:firmware:serial-status",
      tag: WS_METHODS.firmwareSerialStatus,
    }),
    toolchainStatus: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:firmware:toolchain-status",
      tag: WS_METHODS.firmwareToolchainStatus,
      staleTimeMs: 60_000,
      idleTtlMs: 0,
    }),
  };
}
