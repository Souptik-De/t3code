import { part, plural, T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import {
  computeBounds,
  getPartSize,
  partCenter,
  partLabel,
  parseCircuit,
  pinPosition,
  resolveWireColor,
  routeWire,
  wireOverrideKey,
  WIRE_COLOR_CHOICES,
  type CircuitPart,
} from "./circuit";
import type { SampleCircuit } from "./sampleData";

/** Renders FirmwareForge's schematic data as plain SVG, without Wokwi custom elements. */
export function CircuitDiagram({ sample }: { sample: SampleCircuit }) {
  const gt = useGT();
  const [stale, setStale] = useState(false);
  const parsed = parseCircuit(sample.circuit);
  const bounds = computeBounds(parsed.parts);
  const [zoom, setZoom] = useState(1);
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const [selectedWire, setSelectedWire] = useState<string | null>(null);
  const [showPins, setShowPins] = useState(false);
  const [wireColors, setWireColors] = useState<Record<string, string>>({});
  const [resetToken, setResetToken] = useState(0);

  // New sample or a new generated revision drops selections from the old diagram.
  const key = `${sample.id}:${stale}:${resetToken}`;
  const [lastKey, setLastKey] = useState(key);
  if (lastKey !== key) {
    setLastKey(key);
    setSelectedPart(null);
    setSelectedWire(null);
    setWireColors({});
  }

  const partById = new Map(parsed.parts.map((part) => [part.id.toLowerCase(), part]));
  const wires = parsed.connections.flatMap((connection, index) => {
    const fromPart = partById.get(connection.from.split(":")[0]?.toLowerCase() ?? "");
    const toPart = partById.get(connection.to.split(":")[0]?.toLowerCase() ?? "");
    if (!fromPart || !toPart) return [];
    const wireKey = wireOverrideKey(connection.from, connection.to);
    const route = routeWire(
      pinPosition(fromPart, connection.from.split(":")[1] ?? ""),
      pinPosition(toPart, connection.to.split(":")[1] ?? ""),
      partCenter(fromPart),
      partCenter(toPart),
      index % 6,
    );
    return [
      {
        key: wireKey,
        path: route.path,
        label: `${connection.from} → ${connection.to}`,
        labelPoint: route.label,
        color: wireColors[wireKey] ?? resolveWireColor(connection.color, index),
        fromId: fromPart.id.toLowerCase(),
        toId: toPart.id.toLowerCase(),
      },
    ];
  });
  const viewWidth = bounds.width / zoom;
  const viewHeight = bounds.height / zoom;
  const viewX = bounds.minX + (bounds.width - viewWidth) / 2;
  const viewY = bounds.minY + (bounds.height - viewHeight) / 2;
  const highlighted = (wire: (typeof wires)[number]) =>
    selectedPart !== null && (wire.fromId === selectedPart || wire.toId === selectedPart);

  const partSize = (part: CircuitPart) => getPartSize(part.type);
  const partText = (part: CircuitPart, suffix = 0) => ({
    x: (part.left ?? 0) + partSize(part).w / 2,
    y: (part.top ?? 0) + partSize(part).h / 2 + suffix,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{sample.board}</span>
        <span aria-hidden>·</span>
        <span>
          {gt`${plural(
            { count: parsed.parts.length },
            {
              one: part`${{ count: parsed.parts.length }} part`,
              other: part`${{ count: parsed.parts.length }} parts`,
            },
          )}`}
        </span>
        <span aria-hidden>·</span>
        <span>
          {gt`${plural(
            { count: wires.length },
            {
              one: part`${{ count: wires.length }} wire`,
              other: part`${{ count: wires.length }} wires`,
            },
          )}`}
        </span>
        {stale ? (
          <span className="rounded-sm bg-warning/15 px-1.5 py-0.5 text-warning">
            <T>Code changed since generation</T>
          </span>
        ) : null}
      </div>
      {parsed.parseError ? (
        <p className="rounded-md border border-destructive/40 p-2 text-xs text-destructive">
          {parsed.parseError}
        </p>
      ) : null}
      {parsed.issues.map((issue) => (
        <p key={issue.message} className="text-xs text-muted-foreground">
          ⚠ {issue.message}
        </p>
      ))}

      <svg
        viewBox={`${viewX} ${viewY} ${viewWidth} ${viewHeight}`}
        className="h-64 w-full rounded-lg border bg-muted/20"
        role="img"
        aria-label={gt`Schematic of the ${{ name: sample.name }} sample circuit`}
      >
        {wires.map((wire) => (
          <g key={wire.key} opacity={selectedPart && !highlighted(wire) ? 0.3 : 1}>
            <path
              d={wire.path}
              fill="none"
              stroke={wire.color}
              strokeWidth={selectedWire === wire.key || highlighted(wire) ? 4 : 2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {selectedWire === wire.key || highlighted(wire) ? (
              <text
                x={wire.labelPoint.x}
                y={wire.labelPoint.y}
                textAnchor="middle"
                className="fill-foreground font-mono text-3xs"
              >
                {wire.label}
              </text>
            ) : null}
            <path
              d={wire.path}
              fill="none"
              stroke="transparent"
              strokeWidth={12}
              className="cursor-pointer"
              onClick={() => {
                setSelectedWire(wire.key);
                setSelectedPart(null);
              }}
            />
          </g>
        ))}
        {parsed.parts.map((part) => (
          <g
            key={part.id}
            className="cursor-pointer"
            onClick={() => {
              setSelectedPart(part.id.toLowerCase());
              setSelectedWire(null);
            }}
          >
            <rect
              x={part.left ?? 0}
              y={part.top ?? 0}
              width={partSize(part).w}
              height={partSize(part).h}
              rx={6}
              className={cn(
                "fill-card stroke-border",
                selectedPart === part.id.toLowerCase() && "stroke-primary",
              )}
            />
            <text
              {...partText(part)}
              textAnchor="middle"
              dominantBaseline="central"
              className="fill-foreground text-sm font-medium"
            >
              {part.id}
            </text>
            <text
              {...partText(part, 16)}
              textAnchor="middle"
              className="fill-muted-foreground text-3xs"
            >
              {partLabel(part.type)}
            </text>
            {showPins && selectedPart === part.id.toLowerCase() ? (
              <text
                x={(part.left ?? 0) + partSize(part).w / 2}
                y={(part.top ?? 0) - 8}
                textAnchor="middle"
                className="fill-muted-foreground font-mono text-3xs"
              >
                {["GND", "VCC", "D4", "13"].join("  ")}
              </text>
            ) : null}
          </g>
        ))}
      </svg>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="xs"
          variant="outline"
          onClick={() => setZoom((current) => Math.min(2, current + 0.25))}
        >
          <T>Zoom in</T>
        </Button>
        <Button
          size="xs"
          variant="outline"
          onClick={() => setZoom((current) => Math.max(0.5, current - 0.25))}
        >
          <T>Zoom out</T>
        </Button>
        <Button size="xs" variant="outline" onClick={() => setZoom(1)}>
          <T>Fit</T>
        </Button>
        <Button size="xs" variant="outline" onClick={() => setShowPins((current) => !current)}>
          <T>Pin names</T>
        </Button>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            setStale((current) => !current);
            setResetToken((current) => current + 1);
          }}
        >
          <T>Mark sketch changed</T>
        </Button>
        {selectedWire ? (
          <>
            {WIRE_COLOR_CHOICES.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={gt`Wire color ${{ color }}`}
                className="size-5 rounded-full border"
                style={{ background: color }}
                onClick={() => setWireColors((current) => ({ ...current, [selectedWire]: color }))}
              />
            ))}
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setWireColors({});
                setSelectedWire(null);
              }}
            >
              <T>Reset color</T>
            </Button>
          </>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        <T>
          Click a part to highlight its wires, or a wire to recolor it. This schematic is sample
          data rendered locally. No board or simulator is connected.
        </T>
      </p>
    </div>
  );
}
