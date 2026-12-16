import { createFirmwareEnvironmentAtoms } from "@t3tools/client-runtime/state/firmware";
import { emptyFirmwareCircuit, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useMessages } from "gt-react";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";

export const firmwareEnvironment = createFirmwareEnvironmentAtoms(connectionAtomRuntime);

export function useFirmwareCircuit(environmentId: EnvironmentId, threadId: ThreadId) {
  const resolve = useMessages();
  const query = useEnvironmentQuery(
    firmwareEnvironment.circuit({ environmentId, input: { threadId } }),
    resolve,
  );
  return {
    circuit: query.data?.circuit ?? emptyFirmwareCircuit(threadId),
    loaded: query.data !== null,
    error: query.error,
    refresh: query.refresh,
  };
}
