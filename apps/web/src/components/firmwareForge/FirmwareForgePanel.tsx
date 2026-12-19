import { T, useGT, Var } from "gt-react";
import { BookOpen, Cable, CircuitBoard, Code2, Cpu, History, Info, Plus, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type {
  EnvironmentId,
  FirmwareBoard,
  FirmwareIdeImportResult,
  ModelSelection,
  ThreadId,
} from "@t3tools/contracts";
import {
  AuthFilesystemWriteScope,
  AuthTerminalOperateScope,
  ProviderInstanceId,
} from "@t3tools/contracts";

import { m } from "~/i18n/messages";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useEnvironmentProviders } from "~/state/environments";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { firmwareEnvironment, useFirmwareCircuit, useFirmwareToolchain } from "~/state/firmware";
import { WokwiCircuitView } from "./WokwiCircuitView";
import { circuitAtStep, stepTitleForDisplay } from "./stepHistory";
import {
  defaultBlinkSketch,
  highlightSketch,
  isSketchFile,
  SKETCH_DIRECTORY,
  SKETCH_PRIMARY_FILE,
  sketchFileRelativePath,
  sketchFolderAbsolutePath,
  type SketchTokenKind,
} from "./sketch";

type Tab = "schematic" | "sketch" | "boards" | "libraries" | "serial";

const TABS = [
  "schematic",
  "sketch",
  "boards",
  "libraries",
  "serial",
] as const satisfies readonly Tab[];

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

/** Agents often set the board field without adding a part; render it so board pins resolve. */
function withBoardPart(
  circuit: ReturnType<typeof circuitAtStep>,
): ReturnType<typeof circuitAtStep> {
  if (!circuit.board || circuit.parts.some((part) => part.id.toLowerCase() === "board")) {
    return circuit;
  }
  const name = circuit.board.toLowerCase();
  const type = name.includes("esp32")
    ? "wokwi-esp32-devkit-v1"
    : name.includes("nano")
      ? "wokwi-arduino-nano"
      : name.includes("mega")
        ? "wokwi-arduino-mega"
        : "wokwi-arduino-uno";
  return { ...circuit, parts: [{ id: "board", type, left: 40, top: 120 }, ...circuit.parts] };
}

/**
 * FirmwareForge workbench, docked beside a thread. The circuit lives on the server
 * (FirmwareCircuitService) so agents build it through the firmware_* MCP tools while the user edits it here.
 */
export function FirmwareForgePanel({
  environmentId,
  threadId,
  cwd,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly cwd: string | undefined;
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
  const toolchain = useFirmwareToolchain(environmentId);
  const displayedCircuit = withBoardPart(circuitAtStep(circuit, selectedStep));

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
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <ToggleGroup
          aria-label={gt`FirmwareForge sections`}
          variant="segmented"
          className="max-w-full"
          value={[tab]}
          onValueChange={(next) => {
            const value = next[0];
            if (value !== undefined && (TABS as readonly string[]).includes(value)) {
              setTab(value as Tab);
            }
          }}
        >
          {TABS.map((id) => (
            <Toggle key={id} value={id}>
              {id === "schematic" ? <CircuitBoard /> : null}
              {id === "sketch" ? <Code2 /> : null}
              {id === "boards" ? <Cpu /> : null}
              {id === "libraries" ? <BookOpen /> : null}
              {id === "serial" ? <Cable /> : null}
              {id === "schematic" ? <T>Schematic</T> : null}
              {id === "sketch" ? <T>Sketch</T> : null}
              {id === "boards" ? <T>Boards</T> : null}
              {id === "libraries" ? <T>Libraries</T> : null}
              {id === "serial" ? <T>Serial</T> : null}
            </Toggle>
          ))}
        </ToggleGroup>
        <Button
          size="icon-xs"
          variant="ghost"
          className="ms-auto"
          onClick={onClose}
          aria-label={gt`Close FirmwareForge`}
        >
          <X />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col border-t">
        {toolchain?.arduinoCliAvailable === false ? (
          <Alert variant="warning" size="compact" className="m-3 mb-0">
            <Info />
            <AlertTitle>
              <T>Arduino CLI not found</T>
            </AlertTitle>
            <AlertDescription>
              <p>
                <T>
                  Install arduino-cli on the server host to use boards, libraries, compile/upload
                  and the serial monitor.
                </T>
              </p>
              {toolchain.arduinoIdeDetected && toolchain.arduinoIdePath ? (
                <p>
                  <T>
                    Arduino IDE was found at <Var>{toolchain.arduinoIdePath}</Var>, and arduino-cli
                    reuses its board packages and libraries.
                  </T>
                </p>
              ) : null}
              <a
                className="underline underline-offset-2"
                href="https://arduino.github.io/arduino-cli/latest/installation/"
                target="_blank"
                rel="noreferrer"
              >
                <T>Install arduino-cli</T>
              </a>
            </AlertDescription>
          </Alert>
        ) : null}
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
              readOnly={selectedStep !== null}
            />
            {selectedStep !== null && circuit.steps[selectedStep] ? (
              <div className="flex items-center gap-2 border-t bg-muted/30 px-3 py-1.5 text-xs">
                <History className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">
                  <T>Viewing step</T> {selectedStep + 1}/{circuit.steps.length}:{" "}
                  {stepTitleForDisplay(circuit.steps[selectedStep].title)}
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  className="ms-auto shrink-0"
                  onClick={() => setSelectedStep(null)}
                >
                  <T>Back to final</T>
                </Button>
              </div>
            ) : null}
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

        {tab === "sketch" ? (
          <SketchTab
            environmentId={environmentId}
            cwd={cwd}
            board={circuit.board}
            onError={setActionError}
          />
        ) : null}

        {tab === "boards" ? (
          <BoardsTab environmentId={environmentId} onError={setActionError} />
        ) : null}

        {tab === "libraries" ? (
          <LibrariesTab environmentId={environmentId} onError={setActionError} />
        ) : null}

        {tab === "serial" ? (
          <SerialTab environmentId={environmentId} onError={setActionError} />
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
  const importIde = useAtomCommand(firmwareEnvironment.ideImport, { reportFailure: false });
  const [query, setQuery] = useState("");
  const [ran, setRan] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [boards, setBoards] = useState<readonly FirmwareBoard[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [importingIde, setImportingIde] = useState(false);
  const [ideImportResult, setIdeImportResult] = useState<FirmwareIdeImportResult | null>(null);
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
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="xs"
          variant="outline"
          disabled={importingIde || busyId !== null}
          onClick={async () => {
            setImportingIde(true);
            onError(null);
            const result = await importIde({ environmentId, input: {} });
            setImportingIde(false);
            if (result._tag === "Failure") {
              if (!isAtomCommandInterrupted(result)) {
                onError(
                  thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
                );
              }
              return;
            }
            setIdeImportResult(result.value);
            if (result.value.importedBoardManagerUrls.length > 0) {
              void runSearch(query);
            }
          }}
        >
          {importingIde ? <T>Importing…</T> : <T>Import from Arduino IDE</T>}
        </Button>
      </div>
      {ideImportResult ? (
        <div className="space-y-1 rounded-md border bg-muted/30 p-2 text-xs text-muted-foreground">
          {ideImportResult.detected ? (
            <>
              <p>
                <T>Arduino IDE configuration detected.</T>
              </p>
              {ideImportResult.idePath ? (
                <p className="truncate">
                  <T>IDE:</T> {ideImportResult.idePath}
                </p>
              ) : null}
              {ideImportResult.dataDir ? (
                <p className="truncate">
                  <T>Data folder:</T> {ideImportResult.dataDir}
                </p>
              ) : null}
              {ideImportResult.sketchbookDir ? (
                <p className="truncate">
                  <T>Sketchbook:</T> {ideImportResult.sketchbookDir}
                </p>
              ) : null}
              {ideImportResult.importedBoardManagerUrls.length > 0 ? (
                <p>
                  <T>
                    Imported <Var>{ideImportResult.importedBoardManagerUrls.length}</Var> board
                    manager URL(s).
                  </T>
                </p>
              ) : (
                <p>
                  <T>No new board manager URLs to import.</T>
                </p>
              )}
              {ideImportResult.importedLibraries !== undefined &&
              ideImportResult.importedLibraries.length > 0 ? (
                <p>
                  <T>
                    Imported <Var>{ideImportResult.importedLibraries.length}</Var> libraries from
                    the Arduino IDE.
                  </T>
                </p>
              ) : ideImportResult.sharedLibrariesDir !== undefined ? (
                <p className="truncate">
                  <T>Libraries are already shared with the Arduino IDE at</T>{" "}
                  {ideImportResult.sharedLibrariesDir}
                </p>
              ) : null}
            </>
          ) : (
            <p>
              <T>No Arduino IDE installation or folders were found on the server host.</T>
            </p>
          )}
        </div>
      ) : null}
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
function LibrariesTab({
  environmentId,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly onError: (message: string | null) => void;
}) {
  const gt = useGT();
  const search = useAtomCommand(firmwareEnvironment.librarySearch, { reportFailure: false });
  const install = useAtomCommand(firmwareEnvironment.libraryInstall, { reportFailure: false });
  const installZip = useAtomCommand(firmwareEnvironment.libraryInstallZip, {
    reportFailure: false,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [ran, setRan] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [libraries, setLibraries] = useState<
    ReadonlyArray<{
      readonly name: string;
      readonly author?: string | undefined;
      readonly sentence?: string | undefined;
      readonly latest?: string | undefined;
      readonly installed?: string | undefined;
    }>
  >([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const runSearch = async (text: string) => {
    const q = text.trim();
    if (!q) {
      setLibraries([]);
      setRan(false);
      return;
    }
    const result = await search({ environmentId, input: { query: q } });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        onError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`);
      }
      return;
    }
    setRan(true);
    setAvailable(result.value.available);
    setLibraries(result.value.libraries);
    setNotice(result.value.error ?? null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <p className="text-xs text-muted-foreground">
        <T>Search and install Arduino libraries through arduino-cli on the server host.</T>
      </p>
      <div className="flex gap-2">
        <Input
          aria-label={gt`Search Arduino libraries`}
          placeholder={gt`Search libraries…`}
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
      <div className="flex items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file) return;
            setBusyId("__zip__");
            setNotice(null);
            onError(null);
            const zipBase64 = await new Promise<string | null>((resolve) => {
              const reader = new FileReader();
              reader.onload = () => {
                const value = typeof reader.result === "string" ? reader.result : "";
                const comma = value.indexOf(",");
                resolve(comma >= 0 ? value.slice(comma + 1) : value);
              };
              reader.onerror = () => resolve(null);
              reader.readAsDataURL(file);
            });
            if (!zipBase64) {
              setBusyId(null);
              onError(gt`Failed to read the selected .zip file.`);
              return;
            }
            if (zipBase64.length > 11_534_336) {
              setBusyId(null);
              onError(gt`The selected .zip file is too large (max ~8 MB).`);
              return;
            }
            const result = await installZip({
              environmentId,
              input: { fileName: file.name, zipBase64 },
            });
            setBusyId(null);
            if (result._tag === "Failure") {
              if (!isAtomCommandInterrupted(result)) {
                onError(
                  thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
                );
              }
              return;
            }
            setNotice(result.value.output);
            if (query.trim().length > 0) void runSearch(query);
          }}
        />
        <Button
          size="xs"
          variant="outline"
          disabled={busyId !== null}
          onClick={() => fileInputRef.current?.click()}
        >
          {busyId === "__zip__" ? <T>Installing…</T> : <T>Install from .zip</T>}
        </Button>
      </div>
      {available === false ? (
        <p className="text-xs text-muted-foreground">
          <T>
            arduino-cli is not available on the server host, so library search and install are
            unavailable here.
          </T>
        </p>
      ) : null}
      {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
      {ran && available && libraries.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No libraries match this search.</T>
        </p>
      ) : null}
      {libraries.map((lib) => (
        <div
          key={lib.name}
          className="flex items-center justify-between gap-2 rounded-md border p-2"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm">{lib.name}</span>
              {lib.installed ? (
                <Badge variant="success">
                  <T>Installed</T>
                </Badge>
              ) : null}
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {lib.author ? `${lib.author} · ` : ""}
              {lib.latest ? `v${lib.latest}` : ""}
              {lib.sentence ? ` · ${lib.sentence}` : ""}
            </p>
          </div>
          <Button
            size="xs"
            variant="outline"
            disabled={busyId !== null}
            onClick={async () => {
              setBusyId(lib.name);
              setNotice(null);
              const result = await install({ environmentId, input: { name: lib.name } });
              setBusyId(null);
              if (result._tag === "Failure") {
                if (!isAtomCommandInterrupted(result))
                  onError(
                    thrownErrorMessage(squashAtomCommandFailure(result), m) ??
                      gt`An error occurred.`,
                  );
                return;
              }
              setNotice(result.value.output);
              void runSearch(query);
            }}
          >
            {busyId === lib.name ? (
              <T>Installing…</T>
            ) : lib.installed ? (
              <T>Reinstall</T>
            ) : (
              <T>Install</T>
            )}
          </Button>
        </div>
      ))}
    </div>
  );
}

function SerialTab({
  environmentId,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly onError: (message: string | null) => void;
}) {
  const gt = useGT();
  const listPorts = useAtomCommand(firmwareEnvironment.portsList, { reportFailure: false });
  const start = useAtomCommand(firmwareEnvironment.serialStart, { reportFailure: false });
  const stop = useAtomCommand(firmwareEnvironment.serialStop, { reportFailure: false });
  const readStatus = useAtomCommand(firmwareEnvironment.serialStatus, { reportFailure: false });
  const [ports, setPorts] = useState<
    ReadonlyArray<{
      readonly address: string;
      readonly label?: string | undefined;
      readonly boardName?: string | undefined;
      readonly boardFqbn?: string | undefined;
      readonly protocol?: string | undefined;
    }>
  >([]);
  const [portsAvailable, setPortsAvailable] = useState<boolean | null>(null);
  const [selectedPort, setSelectedPort] = useState("");
  const [baud, setBaud] = useState("115200");
  const [status, setStatus] = useState<{
    readonly running: boolean;
    readonly port?: string | undefined;
    readonly baud?: number | undefined;
    readonly lines: readonly string[];
    readonly error?: string | undefined;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshPorts = async () => {
    const result = await listPorts({ environmentId, input: {} });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result))
        onError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`);
      return;
    }
    setPortsAvailable(result.value.available);
    setPorts(result.value.ports);
    setNotice(result.value.error ?? null);
    if (!selectedPort && result.value.ports[0]) setSelectedPort(result.value.ports[0].address);
  };

  const refreshStatus = useStableCallback(async (port?: string) => {
    const result = await readStatus({ environmentId, input: port ? { port } : {} });
    if (result._tag === "Failure") return;
    setStatus(result.value);
  });

  const refreshOnMount = useEffectEvent(() => {
    void refreshPorts();
    void refreshStatus();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads real ports/status when the serial tab mounts
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- reads host state once on mount; this effect only syncs external data
    refreshOnMount();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls real serial output while the monitor is running
  useEffect(() => {
    if (!status?.running) return;
    const id = window.setInterval(() => {
      void refreshStatus(status.port);
    }, 1500);
    return () => window.clearInterval(id);
  }, [status?.running, status?.port, refreshStatus]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <p className="text-xs text-muted-foreground">
        <T>
          Real serial monitor via arduino-cli on the server host. No data is shown unless a device
          is connected and the monitor is started.
        </T>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" variant="outline" onClick={() => void refreshPorts()}>
          <T>Refresh ports</T>
        </Button>
        <select
          aria-label={gt`Serial port`}
          className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
          value={selectedPort}
          onChange={(e) => setSelectedPort(e.currentTarget.value)}
        >
          <option value="">{gt`Select a port`}</option>
          {ports.map((p) => (
            <option key={p.address} value={p.address}>
              {p.address}
              {p.boardName ? ` · ${p.boardName}` : p.label ? ` · ${p.label}` : ""}
            </option>
          ))}
        </select>
        <Input
          aria-label={gt`Baud rate`}
          className="w-24"
          value={baud}
          onChange={(e) => setBaud(e.currentTarget.value)}
        />
        {status?.running ? (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const result = await stop({
                environmentId,
                input: status.port ? { port: status.port } : {},
              });
              if (result._tag === "Success") setStatus(result.value);
            }}
          >
            <T>Stop</T>
          </Button>
        ) : (
          <Button
            size="sm"
            disabled={!selectedPort}
            onClick={async () => {
              const baudNum = Number(baud) || 115200;
              const result = await start({
                environmentId,
                input: { port: selectedPort, baud: baudNum },
              });
              if (result._tag === "Failure") {
                if (!isAtomCommandInterrupted(result))
                  onError(
                    thrownErrorMessage(squashAtomCommandFailure(result), m) ??
                      gt`An error occurred.`,
                  );
                return;
              }
              setStatus(result.value);
            }}
          >
            <T>Start monitor</T>
          </Button>
        )}
      </div>
      {portsAvailable === false ? (
        <p className="text-xs text-muted-foreground">
          <T>
            arduino-cli is not available on the server host, so port detection and serial monitor
            are unavailable here.
          </T>
        </p>
      ) : null}
      {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
      {status?.error ? <p className="text-xs text-destructive">{status.error}</p> : null}
      <div className="min-h-40 flex-1 overflow-auto rounded-md border bg-background p-3 font-mono text-xs">
        {status?.lines?.length ? (
          <pre className="whitespace-pre-wrap">{status.lines.join("\n")}</pre>
        ) : (
          <p className="text-muted-foreground">
            {status?.running ? (
              <T>Monitor is running. Output will appear here when the device sends data.</T>
            ) : (
              <T>No serial output. Start a monitor for a connected device to see real output.</T>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

type SketchStatus =
  | "new"
  | "saved"
  | "load-failed"
  | "save-failed"
  | "compile-ok"
  | "compile-failed"
  | "upload-ok"
  | "upload-failed"
  | null;

interface SketchConsoleEntry {
  readonly id: number;
  readonly ok: boolean;
  readonly output: string;
  readonly error: string | undefined;
}

function SketchTab({
  environmentId,
  cwd,
  board,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | undefined;
  readonly board: string | undefined;
  readonly onError: (message: string | null) => void;
}) {
  const gt = useGT();
  const canWriteFiles = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const canOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const listPorts = useAtomCommand(firmwareEnvironment.portsList, { reportFailure: false });
  const compileSketch = useAtomCommand(firmwareEnvironment.compileSketch, { reportFailure: false });
  const uploadSketch = useAtomCommand(firmwareEnvironment.uploadSketch, { reportFailure: false });

  const listingQuery =
    cwd === undefined
      ? null
      : projectEnvironment.listEntries({
          environmentId,
          input: { cwd, directoryPath: SKETCH_DIRECTORY },
        });
  const { data: listing, refresh: refreshListing } = useEnvironmentQuery(listingQuery, m);
  const fileNames = (() => {
    const names = new Set<string>([SKETCH_PRIMARY_FILE]);
    for (const entry of listing?.entries ?? []) {
      if (entry.kind !== "file") continue;
      const name = entry.path.split(/[\\/]/).pop() ?? entry.path;
      if (isSketchFile(name)) names.add(name);
    }
    return [...names].sort((a, b) =>
      a === SKETCH_PRIMARY_FILE ? -1 : b === SKETCH_PRIMARY_FILE ? 1 : a.localeCompare(b),
    );
  })();

  const [activeFile, setActiveFile] = useState(SKETCH_PRIMARY_FILE);
  const [docs, setDocs] = useState<
    Record<string, { readonly content: string; readonly saved: string | null }>
  >({});
  const [newFileName, setNewFileName] = useState<string | null>(null);
  const [status, setStatus] = useState<SketchStatus>(null);
  const [busy, setBusy] = useState<"save" | "compile" | "upload" | null>(null);
  const [entries, setEntries] = useState<readonly SketchConsoleEntry[]>([]);
  const [ports, setPorts] = useState<
    ReadonlyArray<{
      readonly address: string;
      readonly label?: string | undefined;
      readonly boardName?: string | undefined;
      readonly boardFqbn?: string | undefined;
    }>
  >([]);
  const [selectedPort, setSelectedPort] = useState("");
  const [fqbn, setFqbn] = useState("");
  const gutterRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const nextEntryId = useRef(0);

  const readQuery =
    cwd === undefined
      ? null
      : projectEnvironment.readFile({
          environmentId,
          input: {
            cwd,
            relativePath: sketchFileRelativePath(activeFile),
            allowMissing: true,
          },
        });
  const { data, error: readError, isPending, refresh } = useEnvironmentQuery(readQuery, m);

  const seedDocument = useEffectEvent((text: string, exists: boolean) => {
    setDocs((current) =>
      current[activeFile] !== undefined
        ? current
        : { ...current, [activeFile]: { content: text, saved: exists ? text : null } },
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- seeds each opened sketch file from its workspace read
  useEffect(() => {
    if (data === null) return;
    const exists = data.exists !== false;
    const text = exists
      ? data.contents
      : activeFile === SKETCH_PRIMARY_FILE
        ? defaultBlinkSketch(board)
        : "";
    seedDocument(text, exists);
  }, [data, activeFile, board]);

  const reportReadError = useEffectEvent((message: string) => {
    onError(message);
    setStatus("load-failed");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- surfaces a failed workspace read in the shared error banner
  useEffect(() => {
    if (readError !== null) reportReadError(readError);
  }, [readError]);

  const refreshPorts = useStableCallback(async () => {
    const result = await listPorts({ environmentId, input: {} });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        onError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`);
      }
      return;
    }
    setPorts(result.value.ports);
    if (!selectedPort && result.value.ports[0]) {
      const first = result.value.ports[0];
      setSelectedPort(first.address);
      if (first.boardFqbn) setFqbn(first.boardFqbn);
    }
  });
  const loadPortsOnMount = useEffectEvent(() => {
    void refreshPorts();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads real board ports when the sketch tab mounts
  useEffect(() => {
    loadPortsOnMount();
  }, []);

  const appendEntry = (entry: Omit<SketchConsoleEntry, "id">) => {
    const id = nextEntryId.current++;
    setEntries((current) => [...current, { ...entry, id }]);
  };

  const activeDoc = docs[activeFile];
  const content = activeDoc?.content ?? "";
  const dirty = activeDoc !== undefined && activeDoc.content !== activeDoc.saved;
  const lineCount = content === "" ? 1 : content.split("\n").length;
  const lineKeys: number[] = [];
  let lineOffset = 0;
  for (const line of highlighted) {
    lineKeys.push(lineOffset);
    lineOffset += line.reduce((total, token) => total + token.text.length, 0) + 1;
  }
  const highlighted = highlightSketch(content);

  const updateContent = (value: string) => {
    setDocs((current) => ({
      ...current,
      [activeFile]: { content: value, saved: current[activeFile]?.saved ?? null },
    }));
  };

  const saveFile = async (name: string, text: string): Promise<boolean> => {
    if (cwd === undefined || !canWriteFiles) return false;
    const result = await writeFile({
      environmentId,
      input: { cwd, relativePath: sketchFileRelativePath(name), contents: text },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        onError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`);
        setStatus("save-failed");
      }
      return false;
    }
    setDocs((current) =>
      current[name] === undefined
        ? current
        : { ...current, [name]: { content: current[name].content, saved: current[name].content } },
    );
    return true;
  };

  const save = async (): Promise<boolean> => {
    if (!dirty) return true;
    setBusy("save");
    const ok = await saveFile(activeFile, content);
    setBusy(null);
    if (!ok) return false;
    setStatus("saved");
    refresh();
    refreshListing();
    return true;
  };

  const saveAll = async (): Promise<boolean> => {
    for (const [name, doc] of Object.entries(docs)) {
      if (doc.content === doc.saved) continue;
      if (!(await saveFile(name, doc.content))) return false;
    }
    return true;
  };

  const createFile = async () => {
    const name = (newFileName ?? "").trim();
    if (
      name === "" ||
      !isSketchFile(name) ||
      fileNames.includes(name) ||
      cwd === undefined ||
      !canWriteFiles
    ) {
      return;
    }
    if (!(await saveFile(name, ""))) return;
    setDocs((current) => ({ ...current, [name]: { content: "", saved: "" } }));
    setActiveFile(name);
    setNewFileName(null);
    refreshListing();
  };

  const runCompile = async () => {
    if (cwd === undefined || !canOperate || fqbn.trim() === "" || busy !== null) return;
    setBusy("compile");
    if (!(await saveAll())) {
      setBusy(null);
      return;
    }
    const result = await compileSketch({
      environmentId,
      input: { fqbn: fqbn.trim(), sketchPath: sketchFolderAbsolutePath(cwd) },
    });
    setBusy(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const message =
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`;
        onError(message);
        setStatus("compile-failed");
        appendEntry({ ok: false, output: "", error: message });
      }
      return;
    }
    const value = result.value;
    appendEntry({ ok: value.ok, output: value.output, error: value.error });
    setStatus(value.ok ? "compile-ok" : "compile-failed");
  };

  const runUpload = async () => {
    if (
      cwd === undefined ||
      !canOperate ||
      selectedPort === "" ||
      fqbn.trim() === "" ||
      busy !== null
    ) {
      return;
    }
    setBusy("upload");
    if (!(await saveAll())) {
      setBusy(null);
      return;
    }
    const result = await uploadSketch({
      environmentId,
      input: {
        fqbn: fqbn.trim(),
        sketchPath: sketchFolderAbsolutePath(cwd),
        port: selectedPort,
      },
    });
    setBusy(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const message =
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`;
        onError(message);
        setStatus("upload-failed");
        appendEntry({ ok: false, output: "", error: message });
      }
      return;
    }
    const value = result.value;
    appendEntry({ ok: value.ok, output: value.output, error: value.error });
    setStatus(value.ok ? "upload-ok" : "upload-failed");
  };

  const statusNode = (() => {
    switch (status) {
      case "new":
        return <T>New sketch. Save to create the file.</T>;
      case "saved":
        return <T>Saved.</T>;
      case "load-failed":
        return <T>Could not load the sketch.</T>;
      case "save-failed":
        return <T>Could not save the sketch.</T>;
      case "compile-ok":
        return <T>Compile finished.</T>;
      case "compile-failed":
        return <T>Compile failed.</T>;
      case "upload-ok":
        return <T>Upload finished.</T>;
      case "upload-failed":
        return <T>Upload failed.</T>;
      default:
        return null;
    }
  })();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <span className="text-xs text-muted-foreground">
          <T>Workspace folder</T>
        </span>
        <code className="min-w-0 truncate rounded bg-muted/50 px-1.5 py-0.5 font-mono text-xs">
          {SKETCH_DIRECTORY}/
        </code>
        {dirty ? (
          <Badge variant="outline" size="sm">
            <T>Unsaved changes</T>
          </Badge>
        ) : null}
        <Button
          size="xs"
          variant="outline"
          className="ms-auto"
          disabled={!dirty || !canWriteFiles || busy !== null}
          onClick={() => void save()}
        >
          {busy === "save" ? <T>Saving…</T> : <T>Save</T>}
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        {cwd === undefined ? (
          <p className="text-xs text-destructive">
            <T>No workspace path is available for this thread.</T>
          </p>
        ) : null}
        <div className="flex min-h-56 flex-1 flex-col overflow-hidden rounded-md border bg-background font-mono text-xs">
          <div className="flex items-center gap-1 overflow-x-auto border-b bg-muted/30 px-1 py-1">
            {fileNames.map((name) => {
              const doc = docs[name];
              const fileDirty = doc !== undefined && doc.content !== doc.saved;
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => setActiveFile(name)}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 rounded px-2 py-1 transition-colors",
                    name === activeFile
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {name}
                  {fileDirty ? <span className="size-1.5 rounded-full bg-primary" /> : null}
                </button>
              );
            })}
            {newFileName === null ? (
              <Button
                size="icon-tiny"
                variant="ghost"
                aria-label={gt`New sketch file`}
                onClick={() => setNewFileName("")}
              >
                <Plus />
              </Button>
            ) : (
              <Input
                autoFocus
                aria-label={gt`New sketch file name`}
                className="h-6 w-32"
                placeholder={gt`name.ino`}
                value={newFileName}
                onChange={(event) => setNewFileName(event.currentTarget.value)}
                onBlur={() => setNewFileName(null)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void createFile();
                  if (event.key === "Escape") setNewFileName(null);
                }}
              />
            )}
          </div>
          <div className="flex min-h-0 flex-1">
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="w-10 shrink-0 overflow-hidden border-e bg-muted/30 py-2 pe-2 text-end text-muted-foreground select-none"
            >
              {Array.from({ length: lineCount }, (_, index) => (
                <div key={index} className="leading-5">
                  {index + 1}
                </div>
              ))}
            </div>
            <div className="relative min-w-0 flex-1">
              <div
                ref={highlightRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden p-2 leading-5 whitespace-pre"
              >
                {highlighted.map((line, index) => (
                  <div key={lineKeys[index]}>
                    {line.length === 0
                      ? "\u00a0"
                      : line.map((token, tokenIndex) => (
                          <span
                            key={line
                              .slice(0, tokenIndex)
                              .reduce((total, token) => total + token.text.length, 0)}
                            className={SKETCH_TOKEN_CLASS[token.kind]}
                          >
                            {token.text}
                          </span>
                        ))}
                  </div>
                ))}
              </div>
              <textarea
                aria-label={gt`Sketch source`}
                spellCheck={false}
                readOnly={!canWriteFiles || cwd === undefined}
                className="absolute inset-0 size-full resize-none overflow-auto bg-transparent p-2 leading-5 text-transparent caret-foreground outline-none selection:bg-primary/30"
                value={content}
                onChange={(event) => updateContent(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Tab") return;
                  event.preventDefault();
                  const editor = event.currentTarget;
                  const start = editor.selectionStart;
                  const end = editor.selectionEnd;
                  updateContent(`${content.slice(0, start)}  ${content.slice(end)}`);
                  requestAnimationFrame(() => {
                    editor.selectionStart = start + 2;
                    editor.selectionEnd = start + 2;
                  });
                }}
                onScroll={(event) => {
                  const target = event.currentTarget;
                  if (gutterRef.current) gutterRef.current.scrollTop = target.scrollTop;
                  if (highlightRef.current) {
                    highlightRef.current.scrollTop = target.scrollTop;
                    highlightRef.current.scrollLeft = target.scrollLeft;
                  }
                }}
              />
            </div>
          </div>
        </div>
        <div className="flex min-h-5 items-center gap-2 text-xs">
          {statusNode !== null ? (
            <p
              className={
                status === "load-failed" ||
                status === "save-failed" ||
                status === "compile-failed" ||
                status === "upload-failed"
                  ? "text-destructive"
                  : "text-muted-foreground"
              }
            >
              {statusNode}
            </p>
          ) : isPending ? (
            <p className="text-muted-foreground">
              <T>Loading sketch…</T>
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t pt-2">
          <Button
            size="xs"
            variant="outline"
            disabled={!canOperate || busy !== null || fqbn.trim() === "" || cwd === undefined}
            onClick={() => void runCompile()}
          >
            {busy === "compile" ? <T>Compiling…</T> : <T>Compile</T>}
          </Button>
          <Button
            size="xs"
            disabled={
              !canOperate ||
              busy !== null ||
              selectedPort === "" ||
              fqbn.trim() === "" ||
              cwd === undefined
            }
            onClick={() => void runUpload()}
          >
            {busy === "upload" ? <T>Uploading…</T> : <T>Upload</T>}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => void refreshPorts()}>
            <T>Refresh ports</T>
          </Button>
          <select
            aria-label={gt`Serial port`}
            className="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-xs"
            value={selectedPort}
            onChange={(event) => {
              const address = event.currentTarget.value;
              setSelectedPort(address);
              const port = ports.find((candidate) => candidate.address === address);
              if (port?.boardFqbn) setFqbn(port.boardFqbn);
            }}
          >
            <option value="">{gt`Select a port`}</option>
            {ports.map((port) => (
              <option key={port.address} value={port.address}>
                {port.address}
                {port.boardName ? ` · ${port.boardName}` : port.label ? ` · ${port.label}` : ""}
              </option>
            ))}
          </select>
          <div className="w-44 shrink-0">
            <Input
              aria-label={gt`Board FQBN`}
              value={fqbn}
              placeholder={gt`e.g. arduino:avr:uno`}
              onChange={(event) => setFqbn(event.currentTarget.value)}
            />
          </div>
        </div>

        <div className="flex min-h-24 flex-1 flex-col overflow-hidden rounded-md border bg-background">
          <div className="flex items-center gap-2 border-b bg-muted/30 px-2 py-1">
            <span className="text-xs text-muted-foreground">
              <T>Command output</T>
            </span>
            <Button
              size="xs"
              variant="ghost"
              className="ms-auto"
              disabled={entries.length === 0}
              onClick={() => setEntries([])}
            >
              <T>Clear</T>
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs">
            {entries.length === 0 ? (
              <p className="text-muted-foreground">
                <T>No command output yet.</T>
              </p>
            ) : (
              entries.map((entry) =>
                entry.output.length > 0 || (entry.error ?? "").length > 0 ? (
                  <pre
                    key={entry.id}
                    className={
                      entry.ok
                        ? "whitespace-pre-wrap text-foreground"
                        : "whitespace-pre-wrap text-destructive"
                    }
                  >
                    {entry.output}
                    {entry.error ? `\n${entry.error}` : ""}
                  </pre>
                ) : null,
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const SKETCH_TOKEN_CLASS: Record<SketchTokenKind, string> = {
  plain: "",
  comment: "text-muted-foreground italic",
  string: "text-success-foreground",
  number: "text-warning-foreground",
  keyword: "text-primary",
  type: "text-info-foreground",
  preprocessor: "text-destructive-foreground",
  function: "text-foreground",
};
