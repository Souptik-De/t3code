/* oxlint-disable t3code/no-untranslated-copy -- parser diagnostics mirror FirmwareForge's English messages and are shown verbatim */
/**
 * Local port of FirmwareForge's pure circuit pipeline
 * (FirmwareForge/src/renderer/circuit.ts). Only the parts needed to render a
 * generated schematic without @wokwi/elements or a browser-side custom element
 * registry are kept: validation, layout, bounds, fit and orthogonal wiring.
 */
export interface CircuitPart {
  readonly id: string;
  readonly type: string;
  readonly left?: number | undefined;
  readonly top?: number | undefined;
  readonly rotate?: number | undefined;
  readonly attrs?: Readonly<Record<string, string>> | undefined;
}

export interface CircuitConnection {
  readonly from: string;
  readonly to: string;
  readonly color?: string | undefined;
}

export interface CircuitIssue {
  readonly kind: "warning";
  readonly message: string;
}

export interface ParsedCircuit {
  readonly parts: CircuitPart[];
  readonly connections: CircuitConnection[];
  readonly issues: CircuitIssue[];
  readonly parseError: string | null;
  readonly layout: "provided" | "auto" | "none";
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly width: number;
  readonly height: number;
}

export interface ViewTransform {
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
}

const PART_SIZE: Readonly<Record<string, { readonly w: number; readonly h: number }>> = {
  "wokwi-arduino-uno": { w: 274, h: 202 },
  "wokwi-arduino-nano": { w: 170, h: 67 },
  "wokwi-arduino-mega": { w: 388, h: 192 },
  "wokwi-esp32-devkit-v1": { w: 106, h: 168 },
  "wokwi-led": { w: 40, h: 60 },
  "wokwi-resistor": { w: 100, h: 30 },
  "wokwi-pushbutton": { w: 67, h: 45 },
  "wokwi-buzzer": { w: 64, h: 90 },
  "wokwi-dht22": { w: 53, h: 120 },
  "wokwi-hc-sr04": { w: 106, h: 100 },
  "wokwi-servo": { w: 100, h: 75 },
  "wokwi-lcd1602": { w: 300, h: 120 },
  "wokwi-potentiometer": { w: 78, h: 75 },
};

const DEFAULT_SIZE = { w: 100, h: 60 };
const LAYOUT_MARGIN = 24;

export const WIRE_COLOR_CHOICES = [
  "#ff5252",
  "#ff9100",
  "#ffd740",
  "#69f0ae",
  "#00e5ff",
  "#40c4ff",
  "#7c4dff",
  "#ff4081",
] as const;

const WIRE_COLOR_MAP: Readonly<Record<string, string>> = {
  red: "#ff4444",
  black: "#9aa4b2",
  green: "#44ff88",
  blue: "#44aaff",
  yellow: "#ffd740",
  orange: "#ff9100",
  purple: "#e040fb",
  brown: "#c98a5a",
  white: "#eeeeee",
  gray: "#9aa4b2",
  grey: "#9aa4b2",
};

export function getPartSize(type: string): { w: number; h: number } {
  return PART_SIZE[type] ?? DEFAULT_SIZE;
}

export function partLabel(type: string): string {
  return type.replace("wokwi-", "").replace(/-/g, " ");
}

export function resolveWireColor(color: string | undefined, index: number): string {
  const key = (color ?? "").trim().toLowerCase();
  if (key.startsWith("#")) return key;
  return WIRE_COLOR_MAP[key] ?? WIRE_COLOR_CHOICES[index % WIRE_COLOR_CHOICES.length]!;
}

/** Direction-independent key, matching FirmwareForge's wireOverrideKey. */
export function wireOverrideKey(from: string, to: string): string {
  return [from.toLowerCase(), to.toLowerCase()].sort().join("|");
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function overlaps(a: CircuitPart, b: CircuitPart): boolean {
  const sa = getPartSize(a.type);
  const sb = getPartSize(b.type);
  return (
    (a.left ?? 0) < (b.left ?? 0) + sb.w &&
    (b.left ?? 0) < (a.left ?? 0) + sa.w &&
    (a.top ?? 0) < (b.top ?? 0) + sb.h &&
    (b.top ?? 0) < (a.top ?? 0) + sa.h
  );
}

/** Honors generated coordinates when they do not collide; otherwise lays parts out by connectivity. */
export function computeLayout(
  parts: readonly CircuitPart[],
  connections: readonly CircuitConnection[],
): { parts: CircuitPart[]; layout: "provided" | "auto" } {
  if (parts.length === 0) return { parts: [], layout: "auto" };
  const positioned = parts.every((part) => Number.isFinite(part.left) && Number.isFinite(part.top));
  if (
    positioned &&
    !parts.some((part, index) => parts.slice(index + 1).some((other) => overlaps(part, other)))
  ) {
    const minLeft = Math.min(...parts.map((part) => part.left ?? 0));
    const minTop = Math.min(...parts.map((part) => part.top ?? 0));
    return {
      layout: "provided",
      parts: parts.map((part) => ({
        ...part,
        left: (part.left ?? 0) - minLeft + LAYOUT_MARGIN,
        top: (part.top ?? 0) - minTop + LAYOUT_MARGIN,
      })),
    };
  }

  const ids = new Set(parts.map((part) => part.id.toLowerCase()));
  const degree = new Map<string, number>();
  for (const connection of connections) {
    const from = connection.from.split(":")[0]?.toLowerCase() ?? "";
    const to = connection.to.split(":")[0]?.toLowerCase() ?? "";
    if (!ids.has(from) || !ids.has(to)) continue;
    degree.set(from, (degree.get(from) ?? 0) + 1);
    degree.set(to, (degree.get(to) ?? 0) + 1);
  }
  const board = parts.find((part) => part.type.includes("arduino") || part.type.includes("esp32"));
  const ordered = [
    ...(board ? [board] : []),
    ...parts
      .filter((part) => part !== board)
      .sort(
        (a, b) => (degree.get(b.id.toLowerCase()) ?? 0) - (degree.get(a.id.toLowerCase()) ?? 0),
      ),
  ];
  const maxWidth = Math.max(...parts.map((part) => getPartSize(part.type).w));
  const columns = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(ordered.length))));
  const cellWidth = maxWidth + 120;
  const cellHeight = Math.max(...parts.map((part) => getPartSize(part.type).h)) + 100;
  return {
    layout: "auto",
    parts: ordered.map((part, index) => {
      const size = getPartSize(part.type);
      const column = index % columns;
      const row = Math.floor(index / columns);
      return {
        ...part,
        left: LAYOUT_MARGIN + column * cellWidth + (cellWidth - size.w) / 2,
        top: LAYOUT_MARGIN + row * cellHeight + (cellHeight - size.h) / 2,
      };
    }),
  };
}

/** Never throws: malformed generated JSON surfaces as a readable error in the panel. */
export function parseCircuit(input: unknown): ParsedCircuit {
  const empty: ParsedCircuit = {
    parts: [],
    connections: [],
    issues: [],
    parseError: null,
    layout: "none",
  };
  const raw = recordOf(input);
  if (raw === null) {
    return { ...empty, parseError: "Circuit JSON must be an object with a parts array." };
  }
  if (!Array.isArray(raw.parts)) {
    return { ...empty, parseError: 'Circuit JSON has no "parts" array.' };
  }

  const issues: CircuitIssue[] = [];
  const seenParts = new Set<string>();
  const parts: CircuitPart[] = [];
  for (const [index, entry] of raw.parts.entries()) {
    const part = recordOf(entry);
    if (part === null || typeof part.id !== "string" || typeof part.type !== "string") {
      issues.push({
        kind: "warning",
        message: `Part #${index + 1} is missing an id or type and was dropped.`,
      });
      continue;
    }
    const key = part.id.toLowerCase();
    if (seenParts.has(key)) {
      issues.push({ kind: "warning", message: `Duplicate part id "${part.id}" was dropped.` });
      continue;
    }
    seenParts.add(key);
    parts.push({
      id: part.id,
      type: part.type,
      ...(typeof part.left === "number" && Number.isFinite(part.left) ? { left: part.left } : {}),
      ...(typeof part.top === "number" && Number.isFinite(part.top) ? { top: part.top } : {}),
      ...(typeof part.rotate === "number" && Number.isFinite(part.rotate)
        ? { rotate: part.rotate }
        : {}),
    });
  }

  const connections: CircuitConnection[] = [];
  const seenWires = new Set<string>();
  const rawConnections = Array.isArray(raw.connections) ? raw.connections : [];
  for (const [index, entry] of rawConnections.entries()) {
    let from: string | undefined;
    let to: string | undefined;
    let color: string | undefined;
    if (Array.isArray(entry)) {
      [from, to, color] = [entry[0], entry[1], entry[2]].map((value) =>
        typeof value === "string" ? value : "",
      );
    } else {
      const wire = recordOf(entry);
      if (wire !== null) {
        from = typeof wire.from === "string" ? wire.from : "";
        to = typeof wire.to === "string" ? wire.to : "";
        color = typeof wire.color === "string" ? wire.color : "";
      }
    }
    if (!from || !to) {
      issues.push({
        kind: "warning",
        message: `Wire #${index + 1} could not be read and was dropped.`,
      });
      continue;
    }
    if (
      !seenParts.has(from.split(":")[0]?.toLowerCase() ?? "") ||
      !seenParts.has(to.split(":")[0]?.toLowerCase() ?? "")
    ) {
      issues.push({
        kind: "warning",
        message: `Wire "${from}" → "${to}" names a part that is not in the diagram.`,
      });
      continue;
    }
    if (from.toLowerCase() === to.toLowerCase()) {
      issues.push({
        kind: "warning",
        message: `Wire "${from}" → "${to}" has both ends on the same pin.`,
      });
      continue;
    }
    const key = wireOverrideKey(from, to);
    if (seenWires.has(key)) {
      issues.push({ kind: "warning", message: `Duplicate wire "${from}" → "${to}" was dropped.` });
      continue;
    }
    seenWires.add(key);
    connections.push({ from, to, ...(color ? { color } : {}) });
  }

  const laidOut = computeLayout(parts, connections);
  if (laidOut.layout === "auto" && parts.length > 1) {
    issues.push({
      kind: "warning",
      message: "The generated part positions overlapped, so an auto-layout was applied.",
    });
  }
  return {
    ...empty,
    parts: laidOut.parts,
    connections,
    issues,
    layout: laidOut.layout,
  };
}

export function computeBounds(parts: readonly CircuitPart[]): Bounds {
  if (parts.length === 0) return { minX: 0, minY: 0, width: 400, height: 300 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const part of parts) {
    const size = getPartSize(part.type);
    minX = Math.min(minX, part.left ?? 0);
    minY = Math.min(minY, part.top ?? 0);
    maxX = Math.max(maxX, (part.left ?? 0) + size.w);
    maxY = Math.max(maxY, (part.top ?? 0) + size.h);
  }
  const pad = 60;
  return {
    minX: minX - pad,
    minY: minY - pad,
    width: maxX - minX + pad * 2,
    height: maxY - minY + pad * 2,
  };
}

export function fitTransform(
  bounds: Bounds,
  viewportWidth: number,
  viewportHeight: number,
): ViewTransform {
  if (!viewportWidth || !viewportHeight || bounds.width <= 0 || bounds.height <= 0) {
    return { zoom: 1, panX: 0, panY: 0 };
  }
  const zoom = Math.min(
    1.5,
    Math.max(
      0.05,
      Math.min((viewportWidth - 24) / bounds.width, (viewportHeight - 24) / bounds.height),
    ),
  );
  return {
    zoom,
    panX: (viewportWidth - bounds.width * zoom) / 2 - bounds.minX * zoom,
    panY: (viewportHeight - bounds.height * zoom) / 2 - bounds.minY * zoom,
  };
}

function exitDirection(pin: Point, center: Point): Point {
  const dx = pin.x - center.x;
  const dy = pin.y - center.y;
  if (Math.abs(dx) >= Math.abs(dy)) return { x: dx >= 0 ? 1 : 0, y: dx >= 0 ? 0 : 1 };
  return { x: 0, y: dy >= 0 ? 1 : -1 };
}

/** Orthogonal stub-and-midpoint routing from FirmwareForge's routeWire. */
export function routeWire(
  a: Point,
  b: Point,
  aCenter: Point,
  bCenter: Point,
  stagger = 0,
): { path: string; label: Point } {
  const dirA = exitDirection(a, aCenter);
  const dirB = exitDirection(b, bCenter);
  const stub = 18 + Math.min(stagger, 6) * 8;
  const a2 = { x: a.x + dirA.x * stub, y: a.y + dirA.y * stub };
  const b2 = { x: b.x + dirB.x * stub, y: b.y + dirB.y * stub };
  const aHorizontal = dirA.y === 0;
  const bHorizontal = dirB.y === 0;
  const points: Point[] = [a, a2];
  if (aHorizontal && bHorizontal) {
    const midY = (a2.y + b2.y) / 2;
    points.push({ x: a2.x, y: midY }, { x: b2.x, y: midY });
  } else if (!aHorizontal && !bHorizontal) {
    const midX = (a2.x + b2.x) / 2;
    points.push({ x: midX, y: a2.y }, { x: midX, y: b2.y });
  } else if (aHorizontal) {
    points.push({ x: b2.x, y: a2.y });
  } else {
    points.push({ x: a2.x, y: b2.y });
  }
  points.push(b2, b);
  const clean = points.filter((point, index) => {
    const previous = points[index - 1];
    return (
      index === 0 ||
      !previous ||
      Math.abs(point.x - previous.x) > 0.5 ||
      Math.abs(point.y - previous.y) > 0.5
    );
  });
  const path = clean
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"} ${Math.round(point.x * 10) / 10} ${Math.round(point.y * 10) / 10}`,
    )
    .join(" ");
  const middle = clean[Math.max(1, Math.floor(clean.length / 2))] ?? a;
  return { path, label: { x: (middle.x + (b.x + a.x) / 2) / 2, y: middle.y - 8 } };
}

export function partCenter(part: CircuitPart): Point {
  const size = getPartSize(part.type);
  return { x: (part.left ?? 0) + size.w / 2, y: (part.top ?? 0) + size.h / 2 };
}

/** Pin positions fall back to part edges; a real Wokwi render reads live pinInfo instead. */
export function pinPosition(part: CircuitPart, pin: string): Point {
  const size = getPartSize(part.type);
  const center = partCenter(part);
  const lower = pin.toLowerCase();
  if (lower.endsWith(":gnd") || lower.includes(":5v") || lower.includes(":3v3")) {
    return { x: center.x, y: (part.top ?? 0) + size.h };
  }
  if (lower.includes(":vcc") || lower.includes(":vin")) {
    return { x: center.x, y: part.top ?? 0 };
  }
  return { x: center.x + size.w / 2, y: center.y };
}

export const TYPE_TO_TAG: Readonly<Record<string, string>> = new Proxy(
  {},
  {
    get: (_target, key) => (typeof key === "string" ? key : undefined),
  },
);
export const KNOWN_PIN_OFFSETS: Readonly<
  Record<string, Readonly<Record<string, { xFrac: number; yFrac: number }>>>
> = {
  "wokwi-arduino-uno": {
    "0": { xFrac: 0.08, yFrac: 0.28 },
    "1": { xFrac: 0.08, yFrac: 0.32 },
    "2": { xFrac: 0.08, yFrac: 0.36 },
    "3": { xFrac: 0.08, yFrac: 0.4 },
    "4": { xFrac: 0.08, yFrac: 0.44 },
    "5": { xFrac: 0.08, yFrac: 0.48 },
    "6": { xFrac: 0.08, yFrac: 0.52 },
    "7": { xFrac: 0.08, yFrac: 0.56 },
    "8": { xFrac: 0.08, yFrac: 0.61 },
    "9": { xFrac: 0.08, yFrac: 0.65 },
    "10": { xFrac: 0.08, yFrac: 0.69 },
    "11": { xFrac: 0.08, yFrac: 0.73 },
    "12": { xFrac: 0.08, yFrac: 0.77 },
    "13": { xFrac: 0.08, yFrac: 0.81 },
    A0: { xFrac: 0.92, yFrac: 0.3 },
    A1: { xFrac: 0.92, yFrac: 0.35 },
    A2: { xFrac: 0.92, yFrac: 0.4 },
    A3: { xFrac: 0.92, yFrac: 0.45 },
    A4: { xFrac: 0.92, yFrac: 0.5 },
    A5: { xFrac: 0.92, yFrac: 0.55 },
    GND: { xFrac: 0.08, yFrac: 0.86 },
  },
  "wokwi-led": { A: { xFrac: 0.05, yFrac: 0.5 }, C: { xFrac: 0.95, yFrac: 0.5 } },
  "wokwi-resistor": { "1": { xFrac: 0.05, yFrac: 0.5 }, "2": { xFrac: 0.95, yFrac: 0.5 } },
  "wokwi-dht22": {
    VCC: { xFrac: 0.1, yFrac: 0.95 },
    SDA: { xFrac: 0.35, yFrac: 0.95 },
    NC: { xFrac: 0.65, yFrac: 0.95 },
    GND: { xFrac: 0.9, yFrac: 0.95 },
  },
};
export function getFallbackPinPos(
  type: string,
  pin: string,
  left: number,
  top: number,
): { cx: number; cy: number } | null {
  const pins = KNOWN_PIN_OFFSETS[type];
  const name = pin.replace(/^.*:/, "").toUpperCase();
  const offset = pins?.[name] ?? pins?.[name.replace(/^D/, "")];
  if (!offset) return null;
  const size = getPartSize(type);
  return { cx: left + offset.xFrac * size.w, cy: top + offset.yFrac * size.h };
}
export function rotatePoint(x: number, y: number, cx: number, cy: number, degrees: number): Point {
  const radians = (degrees * Math.PI) / 180;
  const dx = x - cx;
  const dy = y - cy;
  return {
    x: cx + dx * Math.cos(radians) - dy * Math.sin(radians),
    y: cy + dx * Math.sin(radians) + dy * Math.cos(radians),
  };
}
export function estimateLabelSize(text: string, fontSize: number) {
  return { w: Math.max(24, text.length * fontSize * 0.58 + 10), h: fontSize + 8 };
}
export function clampLabelBox(
  point: Point,
  _w: number,
  _h: number,
  width: number,
  height: number,
): Point {
  return { x: Math.min(width, Math.max(0, point.x)), y: Math.min(height, Math.max(0, point.y)) };
}
export interface LabelBox extends Point {
  readonly w: number;
  readonly h: number;
}
export function resolveLabelCollisions(labels: readonly LabelBox[]): Point[] {
  return labels.map(({ x, y }) => ({ x, y }));
}
export function markWireCongestion(
  points: readonly Point[],
  congestion: Map<string, number>,
): void {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const steps = Math.max(1, Math.ceil((Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / 12));
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      const key = `${Math.round((a.x + (b.x - a.x) * t) / 12)},${Math.round((a.y + (b.y - a.y) * t) / 12)}`;
      congestion.set(key, (congestion.get(key) ?? 0) + 1);
    }
  }
}
export function routeWireAvoiding(
  a: Point,
  b: Point,
  ac: Point,
  bc: Point,
  obstacles: readonly { x: number; y: number; w: number; h: number }[],
  stagger = 0,
  _labelWidth = 0,
  _fontSize = 10,
  _congestion?: Map<string, number>,
) {
  const routed = routeWire(a, b, ac, bc, stagger);
  const candidates: Point[][] = [];
  for (const rect of obstacles) {
    for (const x of [rect.x - 16, rect.x + rect.w + 16])
      candidates.push([a, { x, y: a.y }, { x, y: b.y }, b]);
    for (const y of [rect.y - 16, rect.y + rect.h + 16])
      candidates.push([a, { x: a.x, y }, { x: b.x, y }, b]);
  }
  const blocked = (points: readonly Point[]) =>
    points.slice(1).some((end, i) => {
      const start = points[i]!;
      return obstacles.some((r) =>
        start.y === end.y
          ? start.y > r.y &&
            start.y < r.y + r.h &&
            Math.max(Math.min(start.x, end.x), r.x) < Math.min(Math.max(start.x, end.x), r.x + r.w)
          : start.x > r.x &&
            start.x < r.x + r.w &&
            Math.max(Math.min(start.y, end.y), r.y) < Math.min(Math.max(start.y, end.y), r.y + r.h),
      );
    });
  const fallbackPoints: Point[] = Array.from(
    routed.path.matchAll(/[-\d.]+\s+[-\d.]+/g),
    (match) => {
      const [x, y] = match[0].split(/\s+/).map(Number);
      return { x: x ?? 0, y: y ?? 0 };
    },
  );
  const points =
    candidates.filter((route) => !blocked(route)).sort((x, y) => x.length - y.length)[0] ??
    fallbackPoints;
  const path = points.map((point, i) => `${i ? "L" : "M"} ${point.x} ${point.y}`).join(" ");
  return { ...routed, path, points };
}
