import type { TelemetryRow, Segment } from "@/lib/api";

// Heading thresholds from EnergyBreakdown.tsx / FerryMap
const DS_HEADING_MIN = 240;
const DS_HEADING_MAX = 320;
const US_HEADING_MIN = 60;
const US_HEADING_MAX = 160;

export type MotionMode =
  | "ds_forward"
  | "ds_maneuvering"
  | "ds_reversing"
  | "neutral"
  | "us_forward"
  | "us_maneuvering"
  | "us_reversing";

const MODE_ORDER: MotionMode[] = [
  "ds_forward",
  "ds_maneuvering",
  "ds_reversing",
  "neutral",
  "us_forward",
  "us_maneuvering",
  "us_reversing",
];

export const MODE_LABELS: Record<MotionMode, string> = {
  ds_forward: "DS Forward",
  ds_maneuvering: "DS Maneuver",
  ds_reversing: "DS Rev.",
  neutral: "Neutral",
  us_forward: "US Forward",
  us_maneuvering: "US Maneuver",
  us_reversing: "US Rev.",
};

export const MODE_COLORS: Record<MotionMode, string> = {
  ds_forward: "#22c55e",
  ds_maneuvering: "#f97316",
  ds_reversing: "#a855f7",
  neutral: "#a1a1aa",
  us_forward: "#eab308",
  us_maneuvering: "#f97316",
  us_reversing: "#a855f7",
};

interface ClassifiedPoint {
  mode: MotionMode;
  ts: number;
  speed: number;
  power: number;
  timestamp: string;
}

/** Simplified motion mode for map coloring (direction-agnostic). */
export type SimpleMotionMode = "forward" | "maneuvering" | "reversal" | "neutral";

/** Classify a telemetry point into a direction-agnostic motion mode.
 *
 * Two-tier speed threshold:
 *   speed < 0.1 kn → neutral (GPS heading unreliable)
 *   0.1 <= speed < 0.5 kn, power > 1.0 → check heading for reversal only, else neutral
 *   0.1 <= speed < 0.5 kn, power <= 1.0 → neutral (drifting, motors off)
 *   speed >= 0.5 kn → full 4-mode classification
 */
export function classifyMotionMode(
  row: TelemetryRow,
  direction: string
): SimpleMotionMode {
  const speed = row.speed_over_ground;
  const power = row.motor_power_combined;
  const h = row.heading;

  // Truly stationary — GPS heading unreliable
  if (speed < 0.1) return "neutral";

  // Low-speed band (0.1–0.5 kn)
  if (speed < 0.5) {
    // Motors off → drifting, genuinely idle
    if (power <= 1.0) return "neutral";
    // Motors on — only detect reversing
    const inOppositeCorridor =
      direction === "downstream"
        ? h >= US_HEADING_MIN && h <= US_HEADING_MAX
        : h >= DS_HEADING_MIN && h <= DS_HEADING_MAX;
    if (inOppositeCorridor) return "reversal";
    return "neutral";
  }

  // Motors off at speed — coasting
  if (power <= 1.0) return "neutral";

  // Normal speed (>= 0.5 kn) with active motors
  const inOwnCorridor =
    direction === "downstream"
      ? h >= DS_HEADING_MIN && h <= DS_HEADING_MAX
      : h >= US_HEADING_MIN && h <= US_HEADING_MAX;
  if (inOwnCorridor) return "forward";

  const inOppositeCorridor =
    direction === "downstream"
      ? h >= US_HEADING_MIN && h <= US_HEADING_MAX
      : h >= DS_HEADING_MIN && h <= DS_HEADING_MAX;
  if (inOppositeCorridor) return "reversal";

  return "maneuvering";
}

/** Convenience: true when heading is in the opposite direction's corridor. */
export function isReversalPoint(row: TelemetryRow, direction: string): boolean {
  return classifyMotionMode(row, direction) === "reversal";
}

function classifyPoint(
  row: TelemetryRow,
  direction: string
): MotionMode {
  const simple = classifyMotionMode(row, direction);
  if (simple === "neutral") return "neutral";
  if (direction === "downstream") {
    if (simple === "forward") return "ds_forward";
    if (simple === "reversal") return "ds_reversing";
    return "ds_maneuvering";
  }
  if (simple === "forward") return "us_forward";
  if (simple === "reversal") return "us_reversing";
  return "us_maneuvering";
}

export interface ModeChartRow {
  min: number;
  speed: number | null;
  power: number | null;
  mode: string;
  originalTs: string;
}

export interface ModeAnalysisResult {
  chartData: ModeChartRow[];
  boundaries: { min: number }[];
  sectionRanges: { mode: MotionMode; startMin: number; endMin: number }[];
  ticks: number[];
}

interface SegmentData {
  segment: Segment;
  telemetry: TelemetryRow[];
}

export function buildModeAnalysisData(
  segmentData: SegmentData[]
): ModeAnalysisResult {
  if (segmentData.length === 0) {
    return { chartData: [], boundaries: [], sectionRanges: [], ticks: [] };
  }

  // 1. Classify every point
  const buckets: Record<MotionMode, ClassifiedPoint[]> = {
    ds_forward: [],
    ds_maneuvering: [],
    ds_reversing: [],
    neutral: [],
    us_forward: [],
    us_maneuvering: [],
    us_reversing: [],
  };

  for (const { segment, telemetry } of segmentData) {
    for (const row of telemetry) {
      const mode = classifyPoint(row, segment.direction);
      buckets[mode].push({
        mode,
        ts: new Date(row.timestamp).getTime(),
        speed: row.speed_over_ground,
        power: row.motor_power_combined,
        timestamp: row.timestamp,
      });
    }
  }

  // 2. Sort each bucket by original timestamp
  for (const mode of MODE_ORDER) {
    buckets[mode].sort((a, b) => a.ts - b.ts);
  }

  // 3. Concatenate and build cumulative time axis
  const rows: ModeChartRow[] = [];
  const boundaries: { min: number }[] = [];
  const sectionRanges: ModeAnalysisResult["sectionRanges"] = [];
  let cumulativeMin = 0;
  const GAP_BETWEEN_SECTIONS = 0.5; // 30s visual gap in minutes
  const MAX_INTER_POINT_GAP_MS = 5000; // cap gaps at 5s
  const MIN_SECTION_WIDTH = 4; // minimum section width in minutes so labels fit

  for (let modeIdx = 0; modeIdx < MODE_ORDER.length; modeIdx++) {
    const mode = MODE_ORDER[modeIdx];
    const points = buckets[mode];

    if (modeIdx > 0 && rows.length > 0) {
      // Insert null gap row to break lines
      rows.push({
        min: cumulativeMin + GAP_BETWEEN_SECTIONS / 2,
        speed: null,
        power: null,
        mode: MODE_LABELS[mode],
        originalTs: "",
      });
      boundaries.push({ min: cumulativeMin + GAP_BETWEEN_SECTIONS / 2 });
      cumulativeMin += GAP_BETWEEN_SECTIONS;
    }

    if (points.length === 0) {
      sectionRanges.push({ mode, startMin: cumulativeMin, endMin: cumulativeMin });
      continue;
    }

    // Downsample
    const step = Math.max(1, Math.floor(points.length / 120));
    const sampled = points.filter((_, i) => i % step === 0);

    const sectionStart = cumulativeMin;

    for (let i = 0; i < sampled.length; i++) {
      if (i > 0) {
        const dtMs = Math.min(sampled[i].ts - sampled[i - 1].ts, MAX_INTER_POINT_GAP_MS);
        cumulativeMin += dtMs / 60000;
      }

      rows.push({
        min: Math.round(cumulativeMin * 100) / 100,
        speed: sampled[i].speed,
        power: sampled[i].power,
        mode: MODE_LABELS[mode],
        originalTs: sampled[i].timestamp,
      });
    }

    // Pad narrow sections so their labels have room
    const sectionWidth = cumulativeMin - sectionStart;
    if (sectionWidth < MIN_SECTION_WIDTH) {
      cumulativeMin = sectionStart + MIN_SECTION_WIDTH;
      // Add a null spacer so the chart X domain extends to cover the padded area
      rows.push({
        min: Math.round(cumulativeMin * 100) / 100,
        speed: null,
        power: null,
        mode: MODE_LABELS[mode],
        originalTs: "",
      });
    }

    sectionRanges.push({ mode, startMin: sectionStart, endMin: cumulativeMin });
  }

  // Ticks every 5 minutes
  const maxMin = rows.length > 0
    ? Math.max(...rows.filter((r) => r.min != null).map((r) => r.min))
    : 0;
  const tickArr: number[] = [];
  for (let t = 0; t <= maxMin; t += 5) {
    tickArr.push(t);
  }

  return { chartData: rows, boundaries, sectionRanges, ticks: tickArr };
}
