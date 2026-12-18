import { T, useGT } from "gt-react";
import { CircuitBoard, Maximize2, Minus, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, memo } from "react";

import "@wokwi/elements";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Switch } from "~/components/ui/switch";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import {
  clampLabelBox,
  computeBounds,
  computeLayout,
  estimateLabelSize,
  fitTransform,
  getFallbackPinPos,
  getPartSize,
  KNOWN_PIN_OFFSETS,
  markWireCongestion,
  partCenter,
  partLabel,
  resolveLabelCollisions,
  resolveWireColor,
  rotatePoint,
  routeWireAvoiding,
  TYPE_TO_TAG,
  wireOverrideKey,
  WIRE_COLOR_CHOICES,
  type CircuitConnection,
  type CircuitPart,
  type Point,
} from "./circuit";

interface ElementPin {
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

type WokwiElement = HTMLElement & {
  pinInfo?: ElementPin[];
  updateComplete?: Promise<unknown>;
};

const NO_BODY_DRAG_TYPES = new Set([
  "wokwi-potentiometer",
  "wokwi-slide-potentiometer",
  "wokwi-rotary-dialer",
]);

const COLORABLE_PART_TYPES = new Set([
  "wokwi-led",
  "wokwi-rgb-led",
  "wokwi-neopixel",
  "wokwi-neopixel-matrix",
  "wokwi-led-ring",
  "wokwi-led-bar-graph",
]);

const WokwiPart = memo(function WokwiPart({
  part,
  onPinsLoaded,
  onHover,
  isSelected,
  showPins,
  onPartMouseDown,
  onPartClick,
}: {
  part: CircuitPart;
  onPinsLoaded?: (
    partId: string,
    partType: string,
    pins: ElementPin[],
    size: { w: number; h: number },
  ) => void;
  onHover?: (partId: string | null) => void;
  isSelected?: boolean;
  showPins?: boolean;
  onPartMouseDown?: (event: React.MouseEvent, part: CircuitPart) => void;
  onPartClick?: (part: CircuitPart, event: React.MouseEvent) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [localPins, setLocalPins] = useState<readonly ElementPin[]>([]);
  const attrsKey = JSON.stringify(part.attrs ?? {});

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts the Wokwi custom element and syncs its live pinInfo into React state
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    container.replaceChildren();
    const tagName = TYPE_TO_TAG[part.type];
    if (tagName === undefined) {
      const fallback = document.createElement("div");
      fallback.className =
        "flex h-full w-full items-center justify-center rounded-md border border-dashed bg-muted px-2 text-center text-xs text-muted-foreground";
      fallback.textContent = part.type;
      container.appendChild(fallback);
      // oxlint-disable-next-line react/set-state-in-effect -- unknown part types have no pins to sync
      setLocalPins([]);
      return;
    }
    const el = document.createElement(tagName) as WokwiElement;
    try {
      for (const [key, value] of Object.entries(JSON.parse(attrsKey) as Record<string, string>)) {
        el.setAttribute(key, String(value));
      }
    } catch {
      // attrs already validated as strings upstream
    }
    container.appendChild(el);
    void (async () => {
      try {
        if (el.updateComplete) await el.updateComplete;
      } catch {
        // element may not support updateComplete
      }
      // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- cancelled is set by the effect cleanup below
      for (let attempt = 0; attempt < 25 && !cancelled; attempt++) {
        if (el.pinInfo && el.pinInfo.length > 0) {
          const fallback = getPartSize(part.type);
          const size = {
            w: el.offsetWidth || fallback.w,
            h: el.offsetHeight || fallback.h,
          };
          setLocalPins(el.pinInfo);
          onPinsLoaded?.(part.id, part.type, el.pinInfo, size);
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
    })();
    return () => {
      cancelled = true;
      container.replaceChildren();
    };
  }, [part.type, part.id, attrsKey, onPinsLoaded]);

  const size = getPartSize(part.type);
  return (
    <div
      className={cn(
        "absolute select-none",
        isSelected && "rounded-sm ring-2 ring-inset ring-primary",
      )}
      style={{
        left: part.left ?? 0,
        top: part.top ?? 0,
        width: size.w,
        height: size.h,
        transform: part.rotate ? `rotate(${part.rotate}deg)` : undefined,
        zIndex: isSelected ? 20 : 10,
      }}
      onMouseEnter={() => onHover?.(part.id.toLowerCase())}
      onMouseLeave={() => onHover?.(null)}
      onMouseDown={(event) => onPartMouseDown?.(event, part)}
      onClick={(event) => onPartClick?.(part, event)}
    >
      <div ref={containerRef} className="h-full w-full [&>wokwi-*]:max-w-none" />
      <div className="pointer-events-none absolute -bottom-5 left-1/2 -translate-x-1/2 font-mono text-2xs text-muted-foreground">
        {part.id}
      </div>
      {showPins
        ? localPins.map((pin) => (
            <div
              key={pin.name}
              aria-hidden
              className="pointer-events-none absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-background"
              style={{ left: pin.x, top: pin.y }}
            />
          ))
        : null}
    </div>
  );
});

interface WireRender {
  readonly key: string;
  readonly path: string;
  readonly label: Point;
  readonly labelText: string;
  readonly color: string;
  readonly fromPart: string;
  readonly toPart: string;
}

const WireOverlay = memo(function WireOverlay({
  connections,
  parts,
  partMap,
  width,
  height,
  zoom,
  hoveredPartId,
  selectedWireKey,
  onWireClick,
}: {
  connections: readonly CircuitConnection[];
  parts: readonly CircuitPart[];
  partMap: Readonly<Record<string, { cx: number; cy: number }>>;
  width: number;
  height: number;
  zoom: number;
  hoveredPartId: string | null;
  selectedWireKey: string | null;
  onWireClick?: (key: string, label: string, x: number, y: number) => void;
}) {
  const [hoveredWire, setHoveredWire] = useState<number | null>(null);
  const partById = new Map(parts.map((part) => [part.id.toLowerCase(), part]));
  const lowerMap = new Map<string, { cx: number; cy: number }>();
  for (const [key, value] of Object.entries(partMap)) lowerMap.set(key.toLowerCase(), value);

  const findPin = (ref: string): { cx: number; cy: number } | undefined => {
    const lower = ref.toLowerCase();
    const direct = lowerMap.get(lower);
    if (direct) return direct;
    const colon = ref.indexOf(":");
    const partId = (colon >= 0 ? ref.slice(0, colon) : ref).toLowerCase();
    const pinName = colon >= 0 ? ref.slice(colon + 1) : "";
    const candidates = [
      `${partId}:${pinName}`,
      `${partId}:${pinName}.1`,
      `${partId}:${pinName}.2`,
      `${partId}:${pinName.split(".")[0]}`,
      `${partId}:${pinName.replace(/^\D+/, "")}`,
      `${partId}:D${pinName}`,
    ];
    for (const candidate of candidates) {
      const hit = lowerMap.get(candidate.toLowerCase());
      if (hit) return hit;
    }
    const fuzzy = [...lowerMap.keys()].find((key) =>
      key.startsWith(`${partId}:${pinName.toLowerCase()}.`),
    );
    if (fuzzy) return lowerMap.get(fuzzy);
    const part = partById.get(partId);
    if (part) {
      const center = partCenter(part);
      return { cx: center.x, cy: center.y };
    }
    return undefined;
  };

  const wires: WireRender[] = (() => {
    const pinUseCounts = new Map<string, number>();
    const congestion = new Map<string, number>();
    const obstacles = parts.map((part) => ({
      x: part.left ?? 0,
      y: part.top ?? 0,
      ...getPartSize(part.type),
    }));
    const fontSize = Math.min(22, Math.max(9, 10.5 / Math.max(zoom, 0.2)));
    const rendered: WireRender[] = [];
    connections.forEach((connection, index) => {
      const a = findPin(connection.from);
      const b = findPin(connection.to);
      const partA = partById.get(connection.from.split(":")[0]?.toLowerCase() ?? "");
      const partB = partById.get(connection.to.split(":")[0]?.toLowerCase() ?? "");
      if (!a || !b || !partA || !partB) return;
      const fromKey = connection.from.toLowerCase();
      const toKey = connection.to.toLowerCase();
      const stagger = Math.max(pinUseCounts.get(fromKey) ?? 0, pinUseCounts.get(toKey) ?? 0);
      pinUseCounts.set(fromKey, (pinUseCounts.get(fromKey) ?? 0) + 1);
      pinUseCounts.set(toKey, (pinUseCounts.get(toKey) ?? 0) + 1);
      const text = `${connection.from} → ${connection.to}`;
      const est = estimateLabelSize(text, fontSize);
      const routed = routeWireAvoiding(
        { x: a.cx, y: a.cy },
        { x: b.cx, y: b.cy },
        partCenter(partA),
        partCenter(partB),
        obstacles,
        stagger,
        est.w,
        fontSize,
        congestion,
      );
      markWireCongestion(routed.points, congestion);
      rendered.push({
        key: wireOverrideKey(connection.from, connection.to),
        path: routed.path,
        label: clampLabelBox(routed.label, est.w, est.h, width, height),
        labelText: text,
        color: resolveWireColor(connection.color, index),
        fromPart: partA.id.toLowerCase(),
        toPart: partB.id.toLowerCase(),
      });
    });
    return rendered;
  })();

  const connectedToHovered = (wire: WireRender) =>
    hoveredPartId !== null && (wire.fromPart === hoveredPartId || wire.toPart === hoveredPartId);
  const shown = wires.map(
    (wire, index) =>
      hoveredWire === index || connectedToHovered(wire) || selectedWireKey === wire.key,
  );
  const resolvedLabels = (() => {
    const map = new Map<number, Point>();
    const shownIdx = wires.map((_, index) => index).filter((index) => shown[index]);
    if (shownIdx.length > 1) {
      const resolved = resolveLabelCollisions(
        shownIdx.map((index) => {
          const wire = wires[index]!;
          const est = estimateLabelSize(wire.labelText, 10);
          return { x: wire.label.x, y: wire.label.y, w: est.w, h: est.h };
        }),
      );
      shownIdx.forEach((wireIndex, position) => {
        const est = estimateLabelSize(wires[wireIndex]!.labelText, 10);
        map.set(wireIndex, clampLabelBox(resolved[position]!, est.w, est.h, width, height));
      });
    } else if (shownIdx.length === 1) {
      map.set(shownIdx[0]!, wires[shownIdx[0]!]!.label);
    }
    return map;
  })();

  return (
    <svg
      className="pointer-events-none absolute top-0 left-0 overflow-visible"
      style={{ width, height, zIndex: 30 }}
    >
      {wires.map((wire, index) => {
        const active =
          hoveredWire === index || connectedToHovered(wire) || selectedWireKey === wire.key;
        const dimmed = hoveredPartId !== null && !connectedToHovered(wire);
        const label = resolvedLabels.get(index);
        return (
          <g key={wire.key} opacity={dimmed ? 0.3 : 1}>
            <path
              d={wire.path}
              fill="none"
              stroke="var(--color-border)"
              strokeWidth={active ? 7 : 5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <path
              d={wire.path}
              fill="none"
              stroke={wire.color}
              strokeWidth={active ? 4 : 2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeOpacity={0.95}
            />
            {label ? (
              <g>
                <rect
                  x={label.x - estimateLabelSize(wire.labelText, 10).w / 2}
                  y={label.y - estimateLabelSize(wire.labelText, 10).h / 2}
                  width={estimateLabelSize(wire.labelText, 10).w}
                  height={estimateLabelSize(wire.labelText, 10).h}
                  rx={3}
                  className="fill-background stroke-current"
                  fillOpacity={0.92}
                  stroke={wire.color}
                />
                <text
                  x={label.x}
                  y={label.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="fill-foreground font-mono"
                  fontSize={10}
                >
                  {wire.labelText}
                </text>
              </g>
            ) : null}
            <path
              d={wire.path}
              data-wokwi-wire
              fill="none"
              stroke="transparent"
              strokeWidth={14}
              style={{ pointerEvents: "stroke", cursor: "pointer" }}
              onMouseEnter={() => setHoveredWire(index)}
              onMouseLeave={() => setHoveredWire(null)}
              onClick={(event) =>
                onWireClick?.(wire.key, wire.labelText, event.clientX, event.clientY)
              }
            />
          </g>
        );
      })}
    </svg>
  );
});

export interface WokwiCircuitViewProps {
  readonly parts: readonly CircuitPart[];
  readonly connections: readonly CircuitConnection[];
  readonly onMovePart: (partId: string, left: number, top: number) => void;
  readonly onSetWireColor: (from: string, to: string, color: string | null) => void;
  /** A historical build step is on screen; inspect it without editing the live circuit. */
  readonly readOnly?: boolean;
}

export function WokwiCircuitView({
  parts,
  connections,
  onMovePart,
  onSetWireColor,
  readOnly = false,
}: WokwiCircuitViewProps) {
  const gt = useGT();
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [partPins, setPartPins] = useState<
    Record<string, { type: string; pins: readonly ElementPin[]; size?: { w: number; h: number } }>
  >({});
  const [hoveredPartId, setHoveredPartId] = useState<string | null>(null);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [selectedWire, setSelectedWire] = useState<{
    key: string;
    from: string;
    to: string;
  } | null>(null);
  const [pinNamesVisible, setPinNamesVisible] = useState<Record<string, boolean>>({});
  const [dragPos, setDragPos] = useState<{ id: string; left: number; top: number } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(zoom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window drag listeners read the latest zoom outside React renders
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  const draggingRef = useRef(false);
  const dragStart = useRef({ mx: 0, my: 0, px: 0, py: 0 });
  const partDragRef = useRef<{
    id: string;
    mx: number;
    my: number;
    origLeft: number;
    origTop: number;
    moved: boolean;
  } | null>(null);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const pinSigRef = useRef<Record<string, string>>({});
  const fittedForRef = useRef<string | null>(null);

  const laidOut = computeLayout(parts, connections);
  const effectiveParts = laidOut.parts.map((part) => {
    const live = dragPos?.id === part.id ? dragPos : null;
    return live ? { ...part, left: live.left, top: live.top } : part;
  });
  const bounds = computeBounds(effectiveParts);
  const layoutKey = effectiveParts.map((part) => `${part.id}@${part.left},${part.top}`).join(";");

  const handlePinsLoaded = useStableCallback(
    (
      partId: string,
      partType: string,
      pins: readonly ElementPin[],
      size: { w: number; h: number },
    ) => {
      const sig = `${partType}|${size.w}x${size.h}|${pins.map((pin) => `${pin.name}:${pin.x},${pin.y}`).join(";")}`;
      if (pinSigRef.current[partId] === sig) return;
      pinSigRef.current[partId] = sig;
      setPartPins((prev) => ({ ...prev, [partId]: { type: partType, pins, size } }));
    },
  );

  const fitToView = () => {
    const el = wrapRef.current;
    if (!el) return;
    const transform = fitTransform(bounds, el.clientWidth, el.clientHeight);
    setZoom(transform.zoom);
    setPan({ x: transform.panX, y: transform.panY });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fits the diagram to the wrap size when the layout changes
  useEffect(() => {
    if (effectiveParts.length > 0 && fittedForRef.current !== layoutKey) {
      fittedForRef.current = layoutKey;
      // Fit runs after first paint so the wrap has its real size.
      const frame = requestAnimationFrame(fitToView);
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [layoutKey, effectiveParts.length, fitToView]);

  const partCenters = (() => {
    const map: Record<string, { cx: number; cy: number }> = {};
    for (const part of effectiveParts) {
      const size = getPartSize(part.type);
      const left = part.left ?? 0;
      const top = part.top ?? 0;
      const entry = partPins[part.id];
      // The Wokwi element sits at the wrapper's top-left, so its real size decides its center.
      const live = entry?.type === part.type ? (entry.size ?? size) : size;
      const center = { x: left + live.w / 2, y: top + live.h / 2 };
      map[part.id] = { cx: center.x, cy: center.y };
      const offsets = KNOWN_PIN_OFFSETS[part.type];
      if (offsets) {
        const fallbackCenter = partCenter(part);
        for (const pinName of Object.keys(offsets)) {
          const pos = getFallbackPinPos(part.type, pinName, left, top);
          if (pos) {
            const rotated = rotatePoint(
              pos.cx,
              pos.cy,
              fallbackCenter.x,
              fallbackCenter.y,
              part.rotate ?? 0,
            );
            map[`${part.id}:${pinName}`] = { cx: rotated.x, cy: rotated.y };
          }
        }
      }
      if (entry && entry.type === part.type) {
        for (const pin of entry.pins) {
          const relX = pin.x - live.w / 2;
          const relY = pin.y - live.h / 2;
          const rad = ((part.rotate ?? 0) * Math.PI) / 180;
          const rotX = relX * Math.cos(rad) - relY * Math.sin(rad);
          const rotY = relX * Math.sin(rad) + relY * Math.cos(rad);
          map[`${part.id}:${pin.name}`] = { cx: center.x + rotX, cy: center.y + rotY };
        }
      }
    }
    return map;
  })();

  const zoomAt = (clientX: number, clientY: number, nextZoom: number) => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const clamped = Math.min(3, Math.max(0.2, nextZoom));
    setPan({
      x: mx - (mx - pan.x) * (clamped / zoom),
      y: my - (my - pan.y) * (clamped / zoom),
    });
    setZoom(clamped);
  };

  const wasDragClick = (clientX: number, clientY: number) => {
    const down = downPosRef.current;
    return down !== null && Math.hypot(clientX - down.x, clientY - down.y) > 5;
  };

  const handlePartMouseDown = (event: React.MouseEvent, part: CircuitPart) => {
    if (event.button !== 0) return;
    downPosRef.current = { x: event.clientX, y: event.clientY };
    if (readOnly || NO_BODY_DRAG_TYPES.has(part.type)) return;
    partDragRef.current = {
      id: part.id,
      mx: event.clientX,
      my: event.clientY,
      origLeft: part.left ?? 0,
      origTop: part.top ?? 0,
      moved: false,
    };
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window mousemove/mouseup listeners track part drags outside the canvas
  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      const drag = partDragRef.current;
      if (!drag) return;
      const dx = event.clientX - drag.mx;
      const dy = event.clientY - drag.my;
      if (!drag.moved && Math.hypot(dx, dy) > 5) drag.moved = true;
      if (drag.moved) {
        setDragPos({
          id: drag.id,
          left: drag.origLeft + dx / zoomRef.current,
          top: drag.origTop + dy / zoomRef.current,
        });
      }
    };
    const onUp = (event: MouseEvent) => {
      const drag = partDragRef.current;
      if (drag?.moved) {
        onMovePart(
          drag.id,
          Math.round(drag.origLeft + (event.clientX - drag.mx) / zoomRef.current),
          Math.round(drag.origTop + (event.clientY - drag.my) / zoomRef.current),
        );
        setSelectedPartId(drag.id);
      }
      partDragRef.current = null;
      setDragPos(null);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [onMovePart]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener clears the schematic selection on Escape
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSelectedPartId(null);
      setSelectedWire(null);
      setPickerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const selectedPart = effectiveParts.find((part) => part.id === selectedPartId);
  const selectedConnection =
    selectedWire === null
      ? undefined
      : connections.find(
          (connection) => wireOverrideKey(connection.from, connection.to) === selectedWire.key,
        );

  if (effectiveParts.length === 0) {
    return (
      <div className="flex min-h-48 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <div className="mb-1 flex size-10 items-center justify-center rounded-lg border bg-muted/40 text-muted-foreground">
          <CircuitBoard className="size-5" />
        </div>
        <p className="text-sm font-medium">
          <T>No circuit yet</T>
        </p>
        <p className="max-w-sm text-xs text-muted-foreground">
          <T>
            Ask the agent to build one step by step with the firmware tools, use Generate next step
            below, or apply ops yourself. Parts appear here as you add them.
          </T>
        </p>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={wrapRef}
        className="relative min-h-0 flex-1 cursor-grab overflow-hidden bg-muted/20"
        style={{
          backgroundImage: "radial-gradient(var(--border) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
          backgroundPosition: `${pan.x % 24}px ${pan.y % 24}px`,
        }}
        onMouseDown={(event) => {
          if (event.button !== 0 && event.button !== 1) return;
          downPosRef.current = { x: event.clientX, y: event.clientY };
          const target = event.target as HTMLElement;
          // Floating controls and the part/wire hit areas own their own clicks.
          if (
            target.closest("[data-wokwi-overlay]") ||
            target.closest("[data-wokwi-part]") ||
            target.closest("[data-wokwi-wire]")
          ) {
            return;
          }
          setSelectedPartId(null);
          setSelectedWire(null);
          setPickerOpen(false);
          draggingRef.current = true;
          dragStart.current = { mx: event.clientX, my: event.clientY, px: pan.x, py: pan.y };
        }}
        onMouseMove={(event) => {
          if (!draggingRef.current) return;
          setPan({
            x: dragStart.current.px + (event.clientX - dragStart.current.mx),
            y: dragStart.current.py + (event.clientY - dragStart.current.my),
          });
        }}
        onMouseUp={() => {
          draggingRef.current = false;
        }}
        onMouseLeave={() => {
          draggingRef.current = false;
        }}
        onWheel={(event) => {
          zoomAt(event.clientX, event.clientY, zoom - event.deltaY * 0.001 * zoom);
        }}
        onDoubleClick={(event) => {
          const target = event.target as HTMLElement;
          if (
            target.closest("[data-wokwi-part]") ||
            target.closest("[data-wokwi-wire]") ||
            target.closest("[data-wokwi-overlay]")
          ) {
            return;
          }
          fitToView();
        }}
        role="img"
        aria-label={gt`Circuit schematic with ${{ count: effectiveParts.length }} parts`}
      >
        <div
          className="absolute top-0 left-0"
          style={{
            width: bounds.width,
            height: bounds.height,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "0 0",
          }}
        >
          {effectiveParts.map((part) => (
            <div key={part.id} data-wokwi-part>
              <WokwiPart
                part={part}
                onPinsLoaded={handlePinsLoaded}
                onHover={setHoveredPartId}
                isSelected={selectedPartId === part.id}
                showPins={
                  selectedPartId === part.id ||
                  hoveredPartId === part.id.toLowerCase() ||
                  pinNamesVisible[part.id] === true
                }
                onPartMouseDown={handlePartMouseDown}
                onPartClick={(clicked, event) => {
                  if (wasDragClick(event.clientX, event.clientY)) return;
                  setSelectedPartId(clicked.id);
                  setSelectedWire(null);
                  setPickerOpen(true);
                }}
              />
            </div>
          ))}
          <WireOverlay
            connections={connections}
            parts={effectiveParts}
            partMap={partCenters}
            width={bounds.width}
            height={bounds.height}
            zoom={zoom}
            hoveredPartId={hoveredPartId}
            selectedWireKey={selectedWire?.key ?? null}
            onWireClick={(key, _label, x, y) => {
              if (wasDragClick(x, y)) return;
              const connection = connections.find(
                (candidate) => wireOverrideKey(candidate.from, candidate.to) === key,
              );
              setSelectedWire(
                connection ? { key, from: connection.from, to: connection.to } : null,
              );
              setSelectedPartId(null);
              setPickerOpen(!readOnly && connection !== undefined);
            }}
          />
          <PinNameLabels
            parts={effectiveParts}
            partPins={partPins}
            partCenters={partCenters}
            visiblePartIds={
              new Set(
                Object.entries(pinNamesVisible)
                  .filter(([, visible]) => visible)
                  .map(([id]) => id.toLowerCase()),
              )
            }
            bounds={bounds}
            zoom={zoom}
          />
        </div>

        <div
          data-wokwi-overlay
          className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-lg border bg-background/95 p-0.5 shadow-sm backdrop-blur"
        >
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Zoom out`}
            onClick={() => setZoom((current) => Math.max(0.2, current - 0.2))}
          >
            <Minus />
          </Button>
          <span className="min-w-9 text-center font-mono text-2xs text-muted-foreground tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Zoom in`}
            onClick={() => setZoom((current) => Math.min(3, current + 0.2))}
          >
            <Plus />
          </Button>
          <div className="mx-0.5 h-4 w-px bg-border" aria-hidden />
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={fitToView}
            aria-label={gt`Fit circuit to view`}
          >
            <Maximize2 />
          </Button>
        </div>

        {!readOnly && pickerOpen && selectedWire !== null && selectedConnection !== undefined ? (
          <div
            data-wokwi-overlay
            className="absolute bottom-3 left-3 w-60 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md"
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <p className="min-w-0 truncate font-mono text-xs">
                {selectedConnection.from} → {selectedConnection.to}
              </p>
              <Button
                size="icon-tiny"
                variant="ghost"
                aria-label={gt`Close wire editor`}
                onClick={() => {
                  setSelectedWire(null);
                  setPickerOpen(false);
                }}
              >
                <X />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {WIRE_COLOR_CHOICES.map((color) => {
                const active =
                  (selectedConnection.color ?? "").toLowerCase() === color.toLowerCase();
                return (
                  <button
                    key={color}
                    type="button"
                    aria-label={gt`Wire color ${{ color }}`}
                    aria-pressed={active}
                    className={cn(
                      "size-5 rounded-full border transition-transform hover:scale-110",
                      active && "ring-2 ring-foreground ring-offset-1 ring-offset-popover",
                    )}
                    style={{ background: color }}
                    onClick={() => onSetWireColor(selectedWire.from, selectedWire.to, color)}
                  />
                );
              })}
            </div>
            <Button
              size="xs"
              variant="ghost"
              className="mt-2"
              onClick={() => onSetWireColor(selectedWire.from, selectedWire.to, null)}
            >
              <T>Reset color</T>
            </Button>
          </div>
        ) : null}

        {pickerOpen && selectedPart !== undefined && selectedWire === null ? (
          <div
            data-wokwi-overlay
            className="absolute bottom-3 left-3 w-60 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md"
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-mono text-xs">{selectedPart.id}</p>
                <Badge size="sm" variant="secondary" className="mt-1">
                  {partLabel(selectedPart.type)}
                </Badge>
              </div>
              <Button
                size="icon-tiny"
                variant="ghost"
                aria-label={gt`Close part editor`}
                onClick={() => {
                  setSelectedPartId(null);
                  setPickerOpen(false);
                }}
              >
                <X />
              </Button>
            </div>
            <label className="flex items-center justify-between gap-2 text-xs">
              <span>
                <T>Pin names</T>
              </span>
              <Switch
                size="sm"
                checked={pinNamesVisible[selectedPart.id] === true}
                onCheckedChange={(checked) =>
                  setPinNamesVisible((prev) => ({
                    ...prev,
                    [selectedPart.id]: checked === true,
                  }))
                }
              />
            </label>
            {COLORABLE_PART_TYPES.has(selectedPart.type) ? (
              <p className="mt-2 text-xs text-muted-foreground">
                <T>LED color comes from the part attrs; ask the agent to update it.</T>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      <p className="truncate border-t px-3 py-1.5 text-2xs text-muted-foreground">
        <T>
          Drag empty space to pan, scroll to zoom, double-click empty space to fit. Click a part for
          pin names or a wire to recolor it.
        </T>
      </p>
    </div>
  );
}

const PinNameLabels = memo(function PinNameLabels({
  parts,
  partPins,
  partCenters,
  visiblePartIds,
  bounds,
  zoom,
}: {
  parts: readonly CircuitPart[];
  partPins: Readonly<Record<string, { type: string; pins: readonly ElementPin[] }>>;
  partCenters: Readonly<Record<string, { cx: number; cy: number }>>;
  visiblePartIds: ReadonlySet<string>;
  bounds: { width: number; height: number };
  zoom: number;
}) {
  const fontSize = Math.min(26, Math.max(11, 13 / Math.max(zoom, 0.2)));
  const labels: Array<{
    partId: string;
    text: string;
    pin: { cx: number; cy: number };
    x: number;
    y: number;
    w: number;
    h: number;
  }> = [];
  const lowerCenters = new Map<string, { cx: number; cy: number }>();
  for (const [key, value] of Object.entries(partCenters))
    lowerCenters.set(key.toLowerCase(), value);
  for (const part of parts) {
    if (!visiblePartIds.has(part.id.toLowerCase())) continue;
    const center = lowerCenters.get(part.id.toLowerCase());
    if (!center) continue;
    const live = partPins[part.id];
    const names =
      live && live.pins.length > 0
        ? live.pins.map((pin) => pin.name)
        : Object.keys(KNOWN_PIN_OFFSETS[part.type] ?? {});
    for (const name of names) {
      const pin = lowerCenters.get(`${part.id}:${name}`.toLowerCase());
      if (!pin) continue;
      const size = estimateLabelSize(name, fontSize);
      const dx = pin.cx - center.cx;
      const dy = pin.cy - center.cy;
      let x: number;
      let y: number;
      if (Math.abs(dx) >= Math.abs(dy)) {
        x = pin.cx + (dx >= 0 ? 1 : -1) * (8 + size.w / 2);
        y = pin.cy;
      } else {
        x = pin.cx;
        y = pin.cy + (dy >= 0 ? 1 : -1) * (8 + size.h / 2);
      }
      const clamped = clampLabelBox({ x, y }, size.w, size.h, bounds.width, bounds.height);
      labels.push({
        partId: part.id,
        text: name,
        pin,
        x: clamped.x,
        y: clamped.y,
        w: size.w,
        h: size.h,
      });
    }
  }
  if (labels.length === 0) return null;
  const resolved = resolveLabelCollisions(
    labels.map((label) => ({ x: label.x, y: label.y, w: label.w, h: label.h })),
  );
  return (
    <svg
      className="pointer-events-none absolute top-0 left-0 overflow-visible"
      style={{ width: bounds.width, height: bounds.height, zIndex: 40 }}
    >
      {labels.map((label, index) => {
        const pos = resolved[index] ?? label;
        return (
          <g key={`${label.partId}:${label.text}`}>
            <line
              x1={label.pin.cx}
              y1={label.pin.cy}
              x2={pos.x}
              y2={pos.y}
              stroke="currentColor"
              strokeOpacity={0.4}
            />
            <rect
              x={pos.x - label.w / 2}
              y={pos.y - label.h / 2}
              width={label.w}
              height={label.h}
              rx={3}
              className="fill-background stroke-current"
              fillOpacity={0.94}
            />
            <text
              x={pos.x}
              y={pos.y}
              textAnchor="middle"
              dominantBaseline="central"
              className="fill-foreground font-mono"
              fontWeight="bold"
              fontSize={fontSize}
            >
              {label.text}
            </text>
          </g>
        );
      })}
    </svg>
  );
});
