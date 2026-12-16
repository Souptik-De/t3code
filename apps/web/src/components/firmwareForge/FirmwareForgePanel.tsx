import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, FirmwareBoard, ModelSelection, ThreadId } from "@t3tools/contracts";
import { ProviderInstanceId } from "@t3tools/contracts";

import { m } from "~/i18n/messages";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useEnvironmentProviders } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { firmwareEnvironment, useFirmwareCircuit } from "~/state/firmware";
import { WokwiCircuitView } from "./WokwiCircuitView";
import { circuitAtStep, stepTitleForDisplay } from "./stepHistory";

type Tab = "schematic" | "boards" | "serial";

const TABS = ["schematic", "boards", "serial"] as const satisfies readonly Tab[];

const MODEL_STORAGE_KEY = "t3code:firmware:generate-model";

function readStoredModel(): ModelSelection | null {
  try {
    const raw = localStorage.getItem(MODEL_STORAGE_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as { instanceId?: unknown; model?: unknown };
    return typeof parsed.instanceId === "string" && typeof parsed.model === "string"
      ? { instanceId: ProviderInstanceId.make(parsed.instanceId), model: parsed.model }
      : null;
  } catch {
    return null;
  }
}

/**
 * FirmwareForge workbench, docked beside a thread. The circuit lives on the server
 * (FirmwareCircuitService) so agents build it through the firmware_* MCP tools while the user edits it here.
 */
export function FirmwareForgePanel({
  environmentId,
  threadId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [tab, setTab] = useState<Tab>("schematic");
  const [goal, setGoal] = useState("");
  const [generating, setGenerating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [model, setModel] = useState<ModelSelection | null>(() => readStoredModel());
  const [selectedStep, setSelectedStep] = useState<number | null>(null);
  const { circuit, error: circuitError } = useFirmwareCircuit(environmentId, threadId);
  const displayedCircuit = circuitAtStep(circuit, selectedStep);

  const applyOps = useAtomCommand(firmwareEnvironment.applyOps, { reportFailure: false });
  const clearCircuit = useAtomCommand(firmwareEnvironment.clearCircuit, { reportFailure: false });
  const generateStep = useAtomCommand(firmwareEnvironment.generateStep, { reportFailure: false });

  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const modelChoices = providers
    .filter((provider) => provider.supportsTextGeneration !== false)
    .flatMap((provider) =>
      provider.models
        .filter((candidate) => candidate.supportsTextGeneration !== false)
        .map((candidate) => ({
          selection: { instanceId: provider.instanceId, model: candidate.slug } as ModelSelection,
          label: `${provider.displayName ?? provider.instanceId} · ${candidate.shortName ?? candidate.name}`,
        })),
    );
  const effectiveModel =
    model ?? (modelChoices[0]?.selection as ModelSelection | undefined) ?? null;

  const showFailure = (result: Awaited<ReturnType<typeof generateStep>>) => {
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return false;
    const error = squashAtomCommandFailure(result);
    setActionError(thrownErrorMessage(error, m) ?? gt`An error occurred.`);
    return true;
  };

  const onGenerate = async () => {
    const text = goal.trim();
    if (!text || generating) return;
    setSelectedStep(null);
    setGenerating(true);
    setActionError(null);
    const result = await generateStep({
      environmentId,
      input: {
        threadId,
        goal: text,
        ...(effectiveModel === null ? {} : { modelSelection: effectiveModel }),
      },
    });
    setGenerating(false);
    if (!showFailure(result)) setGoal("");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-4 pt-4 pb-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">FirmwareForge</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              <T>Build a circuit with the agent, step by step, and watch it appear here.</T>
            </p>
          </div>
          <Button size="xs" variant="ghost" onClick={onClose} aria-label={gt`Close FirmwareForge`}>
            ✕
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-1">
          {TABS.map((id) => (
            <Button
              key={id}
              size="xs"
              variant={tab === id ? "secondary" : "ghost"}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
            >
              {id === "schematic" ? <T>Schematic</T> : null}
              {id === "boards" ? <T>Boards</T> : null}
              {id === "serial" ? <T>Serial</T> : null}
            </Button>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col border-t">
        {circuitError ? <p className="px-4 pt-3 text-xs text-destructive">{circuitError}</p> : null}
        {actionError ? <p className="px-4 pt-3 text-xs text-destructive">{actionError}</p> : null}

        {tab === "schematic" ? (
          <>
            <WokwiCircuitView
              parts={displayedCircuit.parts}
              connections={displayedCircuit.connections}
              onMovePart={(partId, left, top) => {
                void applyOps({
                  environmentId,
                  input: { threadId, ops: [{ kind: "movePart", partId, left, top }] },
                });
              }}
              onSetWireColor={(from, to, color) => {
                void applyOps({
                  environmentId,
                  input: {
                    threadId,
                    ops: [{ kind: "setWireColor", from, to, color }],
                  },
                });
              }}
            />
            <ol
              aria-label={gt`Circuit build steps`}
              className="flex shrink-0 gap-1 overflow-x-auto border-t p-2"
            >
              {circuit.steps.length === 0 ? (
                <li className="text-xs text-muted-foreground">
                  <T>No steps yet. Ask the agent to start with the board.</T>
                </li>
              ) : (
                circuit.steps.map((step, index) => (
                  <li key={step.id} className="shrink-0">
                    <Button
                      size="xs"
                      variant={
                        (selectedStep ?? circuit.steps.length - 1) === index ? "secondary" : "ghost"
                      }
                      aria-pressed={(selectedStep ?? circuit.steps.length - 1) === index}
                      title={step.detail ?? step.title}
                      onClick={() => setSelectedStep(index)}
                    >
                      {index + 1}. {stepTitleForDisplay(step.title)}
                    </Button>
                  </li>
                ))
              )}
              {circuit.steps.length > 0 ? (
                <li className="shrink-0">
                  <Button
                    size="xs"
                    variant={selectedStep === null ? "secondary" : "ghost"}
                    aria-pressed={selectedStep === null}
                    onClick={() => setSelectedStep(null)}
                  >
                    <T>Final</T>
                  </Button>
                </li>
              ) : null}
            </ol>
            <div className="flex shrink-0 flex-col gap-2 border-t p-3">
              <div className="flex gap-2">
                <Input
                  aria-label={gt`Next step goal`}
                  placeholder={gt`Next step, e.g. add a DHT22 sensor on pin 4`}
                  value={goal}
                  onChange={(event) => setGoal(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void onGenerate();
                  }}
                />
                <Button
                  size="sm"
                  disabled={generating || goal.trim().length === 0}
                  onClick={() => void onGenerate()}
                >
                  {generating ? <T>Building…</T> : <T>Generate step</T>}
                </Button>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <label htmlFor="firmware-model-picker">
                  <T>Model for generated steps</T>
                </label>
                <select
                  id="firmware-model-picker"
                  className="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-xs text-foreground"
                  value={
                    effectiveModel === null
                      ? ""
                      : `${effectiveModel.instanceId}\u0000${effectiveModel.model}`
                  }
                  onChange={(event) => {
                    const [instanceId, modelId] = event.currentTarget.value.split("\u0000");
                    if (!instanceId || !modelId) return;
                    const selection: ModelSelection = {
                      instanceId: ProviderInstanceId.make(instanceId),
                      model: modelId,
                    };
                    setModel(selection);
                    try {
                      localStorage.setItem(MODEL_STORAGE_KEY, JSON.stringify(selection));
                    } catch {
                      // storage unavailable; selection still applies this session
                    }
                  }}
                >
                  {modelChoices.length === 0 ? (
                    <option value="">
                      <T>No text-generation models available</T>
                    </option>
                  ) : (
                    modelChoices.map((choice) => (
                      <option
                        key={`${choice.selection.instanceId}\u0000${choice.selection.model}`}
                        value={`${choice.selection.instanceId}\u0000${choice.selection.model}`}
                      >
                        {choice.label}
                      </option>
                    ))
                  )}
                </select>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    void clearCircuit({ environmentId, input: { threadId } });
                  }}
                >
                  <T>Clear circuit</T>
                </Button>
              </div>
            </div>
          </>
        ) : null}

        {tab === "boards" ? (
          <BoardsTab environmentId={environmentId} onError={setActionError} />
        ) : null}

        {tab === "serial" ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            <div className="max-w-sm text-center">
              <p className="font-medium">
                <T>No serial device is connected.</T>
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                <T>This panel does not currently connect to serial devices.</T>
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function BoardsTab({
  environmentId,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly onError: (message: string | null) => void;
}) {
  const gt = useGT();
  const search = useAtomCommand(firmwareEnvironment.boardSearch, { reportFailure: false });
  const install = useAtomCommand(firmwareEnvironment.boardInstall, { reportFailure: false });
  const [query, setQuery] = useState("");
  const [ran, setRan] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [boards, setBoards] = useState<readonly FirmwareBoard[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const runSearch = async (text: string) => {
    const result = await search({ environmentId, input: { query: text } });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        onError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`);
      }
      return;
    }
    setRan(true);
    setAvailable(result.value.available);
    setBoards(result.value.boards);
    setNotice(result.value.error ?? null);
  };

  const runSearchOnMount = useEffectEvent(() => {
    void runSearch("");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the arduino-cli catalog when the boards tab first mounts
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- starting the catalog search marks the boards tab loading
    runSearchOnMount();
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <p className="text-xs text-muted-foreground">
        <T>
          Searched live through arduino-cli on the server host. Installs run there and can take a
          few minutes.
        </T>
      </p>
      <div className="flex gap-2">
        <Input
          aria-label={gt`Search board platforms`}
          placeholder={gt`Search boards or platforms…`}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void runSearch(query);
          }}
        />
        <Button size="sm" variant="outline" onClick={() => void runSearch(query)}>
          <T>Search</T>
        </Button>
      </div>
      {available === false ? (
        <p className="text-xs text-muted-foreground">
          <T>
            arduino-cli is not available on the server host, so board search and install are
            unavailable here. Install arduino-cli there and search again.
          </T>
        </p>
      ) : null}
      {notice && available ? <p className="text-xs text-destructive">{notice}</p> : null}
      {ran && available && boards.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No boards match this search.</T>
        </p>
      ) : null}
      {boards.map((board) => (
        <div
          key={board.id}
          className="flex items-center justify-between gap-2 rounded-md border p-2"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm">{board.name}</span>
              {board.installed ? (
                <Badge variant="success">
                  <T>Installed</T>
                </Badge>
              ) : null}
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {board.maintainer ? `${board.maintainer} · ` : ""}
              {board.id}
              {board.latest ? ` · v${board.latest}` : ""}
            </p>
          </div>
          <Button
            size="xs"
            variant="outline"
            disabled={busyId !== null}
            onClick={async () => {
              setBusyId(board.id);
              setNotice(null);
              const result = await install({ environmentId, input: { core: board.id } });
              setBusyId(null);
              if (result._tag === "Failure") {
                if (!isAtomCommandInterrupted(result)) {
                  onError(
                    thrownErrorMessage(squashAtomCommandFailure(result), m) ??
                      gt`An error occurred.`,
                  );
                }
                return;
              }
              setNotice(result.value.output);
              void runSearch(query);
            }}
          >
            {busyId === board.id ? (
              <T>Installing…</T>
            ) : board.installed ? (
              <T>Update</T>
            ) : (
              <T>Install</T>
            )}
          </Button>
        </div>
      ))}
    </div>
  );
}
