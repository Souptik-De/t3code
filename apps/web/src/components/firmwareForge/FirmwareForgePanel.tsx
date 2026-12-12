import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import { CircuitDiagram } from "./CircuitDiagram";
import { SAMPLE_BOARDS, SAMPLE_CIRCUITS, SAMPLE_PLAN, SAMPLE_SERIAL_LINES } from "./sampleData";

type Tab = "overview" | "schematic" | "boards" | "plan" | "serial";

const TABS = [
  "overview",
  "schematic",
  "boards",
  "plan",
  "serial",
] as const satisfies readonly Tab[];

/**
 * FirmwareForge's special features, docked beside a thread. The workbench data
 * is local: FirmwareForge's real features run through Electron IPC
 * (`FirmwareForge/src/preload.ts`) to Gemini/Groq, arduino-cli and a serial
 * device, none of which this web panel has access to.
 */
export function FirmwareForgePanel({ onClose }: { readonly onClose: () => void }) {
  const gt = useGT();
  const [tab, setTab] = useState<Tab>("overview");
  const [circuitId, setCircuitId] = useState(SAMPLE_CIRCUITS[0]!.id);
  const [query, setQuery] = useState("");
  const [installed, setInstalled] = useState<readonly string[]>(["arduino:avr"]);
  const [done, setDone] = useState<readonly number[]>([]);
  const [serialCleared, setSerialCleared] = useState(false);

  const sample = SAMPLE_CIRCUITS.find((entry) => entry.id === circuitId) ?? SAMPLE_CIRCUITS[0]!;
  const boards = SAMPLE_BOARDS.filter((board) =>
    `${board.name} ${board.id} ${board.maintainer}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const planProgress = Math.round((done.length / SAMPLE_PLAN.length) * 100);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-4 pt-4 pb-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">FirmwareForge</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              <T>Embedded workbench features from FirmwareForge, shown locally.</T>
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
              {id === "overview" ? <T>Overview</T> : null}
              {id === "schematic" ? <T>Schematic</T> : null}
              {id === "boards" ? <T>Boards</T> : null}
              {id === "plan" ? <T>Plan</T> : null}
              {id === "serial" ? <T>Serial</T> : null}
            </Button>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col border-t">
        {tab === "overview" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
            <FeatureRow
              title={<T>Agent modes</T>}
              description={
                <T>
                  Chat guidance, an interactive build plan, and fast code generation from the
                  FirmwareForge agent panel.
                </T>
              }
              badge={<T>Plan demo</T>}
              onClick={() => setTab("plan")}
            />
            <FeatureRow
              title={<T>Circuit simulation</T>}
              description={
                <T>
                  Parse a generated schematic, lay out parts, route wires and inspect pin labels.
                </T>
              }
              badge={<T>Sample data</T>}
              onClick={() => setTab("schematic")}
            />
            <FeatureRow
              title={<T>Board and library manager</T>}
              description={
                <T>
                  Search platform cores and install or update them through arduino-cli in the
                  original app.
                </T>
              }
              badge={<T>Simulated</T>}
              onClick={() => setTab("boards")}
            />
            <FeatureRow
              title={<T>Serial monitor</T>}
              description={<T>Read output from a connected board in the original app.</T>}
              badge={<T>Simulated</T>}
              onClick={() => setTab("serial")}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              <T>
                Only the schematic, plan, board search and serial views run here. AI generation,
                compiling, flashing and live serial I/O still require the FirmwareForge app and its
                hardware.
              </T>
            </p>
          </div>
        ) : null}

        {tab === "schematic" ? (
          <>
            <div className="flex flex-wrap gap-1 px-4 pt-3">
              {SAMPLE_CIRCUITS.map((entry) => (
                <Button
                  key={entry.id}
                  size="xs"
                  variant={entry.id === circuitId ? "secondary" : "ghost"}
                  onClick={() => setCircuitId(entry.id)}
                >
                  {entry.name}
                </Button>
              ))}
            </div>
            <CircuitDiagram key={circuitId} sample={sample} />
          </>
        ) : null}

        {tab === "boards" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <p className="text-xs text-muted-foreground">
              <T>
                Simulated local catalog. The original app searches arduino-cli cores here; no CLI
                call is made from this panel.
              </T>
            </p>
            <Input
              aria-label={gt`Search board platforms`}
              placeholder={gt`Search boards or platforms…`}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            {boards.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>No boards match this search.</T>
              </p>
            ) : null}
            {boards.map((board) => {
              const isInstalled = installed.includes(board.id);
              return (
                <div
                  key={board.id}
                  className="flex items-center justify-between gap-2 rounded-md border p-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm">{board.name}</span>
                      {isInstalled ? (
                        <Badge variant="success">
                          <T>Installed</T>
                        </Badge>
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {board.maintainer} · {board.id} · v{board.latest}
                    </p>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    // Real integration point: replace with a server RPC wrapping `arduino-cli core install`.
                    onClick={() =>
                      setInstalled((current) =>
                        current.includes(board.id)
                          ? current.filter((id) => id !== board.id)
                          : [...current, board.id],
                      )
                    }
                  >
                    {isInstalled ? <T>Remove</T> : <T>Install</T>}
                  </Button>
                </div>
              );
            })}
          </div>
        ) : null}

        {tab === "plan" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <p className="text-xs text-muted-foreground">
              <T>Example plan from FirmwareForge's planning mode. Ticking steps is local only.</T>
            </p>
            <div className="text-xs text-muted-foreground" aria-label={gt`Plan progress`}>
              <T>Progress</T>: {planProgress}%
            </div>
            <ol className="flex flex-col gap-1">
              {SAMPLE_PLAN.map((step, index) => (
                <li key={step}>
                  <label className="flex cursor-pointer items-start gap-2 rounded-md p-2 text-sm hover:bg-accent/50">
                    <input
                      type="checkbox"
                      checked={done.includes(index)}
                      className="mt-0.5 size-3.5 shrink-0"
                      onChange={() =>
                        setDone((current) =>
                          current.includes(index)
                            ? current.filter((value) => value !== index)
                            : [...current, index],
                        )
                      }
                    />
                    <span
                      className={cn(done.includes(index) && "text-muted-foreground line-through")}
                    >
                      {step}
                    </span>
                  </label>
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        {tab === "serial" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <p className="text-xs text-muted-foreground">
              <T>Simulated serial output. No device is connected.</T>
            </p>
            <div className="rounded-md border bg-muted/30 p-3 font-mono text-xs">
              {serialCleared ? (
                <p className="text-muted-foreground">
                  <T>Buffer cleared.</T>
                </p>
              ) : (
                SAMPLE_SERIAL_LINES.map((line) => <p key={line}>{line}</p>)
              )}
            </div>
            {/* Real integration point: subscribe to the server's serial-port stream instead of the sample buffer. */}
            <Button
              size="xs"
              variant="outline"
              onClick={() => setSerialCleared((current) => !current)}
            >
              {serialCleared ? <T>Show sample output</T> : <T>Clear buffer</T>}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function FeatureRow(props: {
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly badge: ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <Button
      size="multiline"
      variant="outline"
      className="h-auto w-full items-start justify-start text-left"
      onClick={props.onClick}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium">{props.title}</span>
        <span className="text-xs font-normal text-muted-foreground">{props.description}</span>
      </span>
      <Badge variant="secondary" size="sm" className="shrink-0">
        {props.badge}
      </Badge>
    </Button>
  );
}
