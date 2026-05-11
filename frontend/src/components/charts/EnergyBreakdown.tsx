"use client";

import { memo, useMemo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import type { TelemetryRow, Segment } from "@/lib/api";

// Same heading thresholds as FerryMap
const DS_HEADING_MIN = 240;
const DS_HEADING_MAX = 320;
const US_HEADING_MIN = 60;
const US_HEADING_MAX = 160;

type MovementState = "forward" | "maneuvering" | "reversing" | "stopped";

function classifyState(
  speed: number,
  heading: number,
  direction: string
): MovementState {
  // Truly stationary — GPS heading unreliable below 0.1 kn
  if (speed < 0.1) return "stopped";

  // Low-speed band (0.1–0.5 kn): only detect reversing, otherwise stopped
  if (speed < 0.5) {
    if (direction === "downstream" && heading >= US_HEADING_MIN && heading <= US_HEADING_MAX) return "reversing";
    if (direction === "upstream" && heading >= DS_HEADING_MIN && heading <= DS_HEADING_MAX) return "reversing";
    return "stopped";
  }

  // Normal speed (>= 0.5 kn): full 4-state classification
  if (direction === "downstream") {
    if (heading >= DS_HEADING_MIN && heading <= DS_HEADING_MAX) return "forward";
    if (heading >= US_HEADING_MIN && heading <= US_HEADING_MAX) return "reversing";
  } else {
    if (heading >= US_HEADING_MIN && heading <= US_HEADING_MAX) return "forward";
    if (heading >= DS_HEADING_MIN && heading <= DS_HEADING_MAX) return "reversing";
  }
  return "maneuvering";
}

export interface Breakdown {
  forward: number;
  maneuvering: number;
  reversing: number;
  stopped: number;
  total: number;
  forward_time: number;
  maneuvering_time: number;
  reversing_time: number;
  stopped_time: number;
  total_time: number;
}

export function computeBreakdown(
  telemetry: TelemetryRow[],
  direction: string
): Breakdown {
  const result: Breakdown = {
    forward: 0, maneuvering: 0, reversing: 0, stopped: 0, total: 0,
    forward_time: 0, maneuvering_time: 0, reversing_time: 0, stopped_time: 0, total_time: 0,
  };
  if (telemetry.length < 2) return result;

  for (let i = 0; i < telemetry.length - 1; i++) {
    const r = telemetry[i];
    const next = telemetry[i + 1];

    const t0 = new Date(r.timestamp).getTime();
    const t1 = new Date(next.timestamp).getTime();
    const dtHours = (t1 - t0) / 3600000;

    // Skip unreasonable gaps (> 5 min between points = likely between segments)
    if (dtHours > 5 / 60) continue;

    const avgPower = (r.motor_power_combined + next.motor_power_combined) / 2;
    const energy = avgPower * dtHours;

    const state = classifyState(r.speed_over_ground, r.heading, direction);
    result[state] += energy;
    result.total += energy;
    result[`${state}_time` as keyof Breakdown] =
      (result[`${state}_time` as keyof Breakdown] as number) + dtHours;
    result.total_time += dtHours;
  }

  return result;
}

// --- Single trip breakdown ---

interface SingleTripProps {
  telemetry: TelemetryRow[];
  direction: string;
}

export const SingleTripEnergyBreakdown = memo(function SingleTripEnergyBreakdown({
  telemetry,
  direction,
}: SingleTripProps) {
  const breakdown = useMemo(
    () => computeBreakdown(telemetry, direction),
    [telemetry, direction]
  );

  if (breakdown.total === 0) return null;

  return <BreakdownDisplay breakdown={breakdown} />;
});

// --- Full ride breakdown (all segments combined) ---

interface FullRideProps {
  segmentData: { segment: Segment; telemetry: TelemetryRow[] }[];
}

export const FullRideEnergyBreakdown = memo(function FullRideEnergyBreakdown({
  segmentData,
}: FullRideProps) {
  const breakdown = useMemo(() => {
    const total: Breakdown = {
      forward: 0, maneuvering: 0, reversing: 0, stopped: 0, total: 0,
      forward_time: 0, maneuvering_time: 0, reversing_time: 0, stopped_time: 0, total_time: 0,
    };

    for (const { segment, telemetry } of segmentData) {
      const b = computeBreakdown(telemetry, segment.direction);
      total.forward += b.forward;
      total.maneuvering += b.maneuvering;
      total.reversing += b.reversing;
      total.stopped += b.stopped;
      total.total += b.total;
      total.forward_time += b.forward_time;
      total.maneuvering_time += b.maneuvering_time;
      total.reversing_time += b.reversing_time;
      total.stopped_time += b.stopped_time;
      total.total_time += b.total_time;
    }

    return total;
  }, [segmentData]);

  if (breakdown.total === 0) return null;

  return <BreakdownDisplay breakdown={breakdown} />;
});

// --- State config ---

const STATE_CONFIG = [
  { key: "forward" as const, label: "Forward", color: "#3b82f6" },
  { key: "maneuvering" as const, label: "Maneuvering", color: "#f97316" },
  { key: "reversing" as const, label: "Reversing", color: "#a855f7" },
  { key: "stopped" as const, label: "Stopped", color: "#ef4444" },
];

// --- Shared display component: grouped vertical bar chart + table ---

interface ChartRow {
  state: string;
  "% Energy": number;
  "% Time": number;
  energyKwh: number;
  timeMin: number;
  energyPct: number;
  timePct: number;
}

function BreakdownDisplay({ breakdown }: { breakdown: Breakdown }) {
  const chartData: ChartRow[] = STATE_CONFIG.map(({ key, label }) => {
    const energyPct = breakdown.total > 0 ? (breakdown[key] / breakdown.total) * 100 : 0;
    const timePct = breakdown.total_time > 0
      ? (breakdown[`${key}_time` as keyof Breakdown] as number / breakdown.total_time) * 100
      : 0;
    return {
      state: label,
      "% Energy": +energyPct.toFixed(1),
      "% Time": +timePct.toFixed(1),
      energyKwh: breakdown[key],
      timeMin: (breakdown[`${key}_time` as keyof Breakdown] as number) * 60,
      energyPct: +energyPct.toFixed(1),
      timePct: +timePct.toFixed(1),
    };
  });

  return (
    <div className="space-y-3">
      {/* Grouped vertical bar chart */}
      <ResponsiveContainer width="100%" height={250}>
        <BarChart data={chartData} barCategoryGap="20%">
          <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
          <XAxis
            dataKey="state"
            tick={{ fill: "#d1d5db", fontSize: 11 }}
            axisLine={{ stroke: "#4b5563" }}
            tickLine={{ stroke: "#4b5563" }}
          />
          <YAxis
            domain={[0, 100]}
            tick={{ fill: "#9ca3af", fontSize: 11 }}
            tickFormatter={(v: number) => `${v}%`}
            axisLine={{ stroke: "#4b5563" }}
            tickLine={{ stroke: "#4b5563" }}
          />
          <Tooltip
            content={({ payload, label }) => {
              if (!payload || payload.length === 0) return null;
              const row = payload[0].payload as ChartRow;
              return (
                <div className="bg-gray-800 border border-gray-700 rounded-lg p-2 text-xs text-gray-200">
                  <p className="font-medium mb-1">{label}</p>
                  <p>
                    <span className="inline-block w-2 h-2 rounded-full mr-1" style={{ backgroundColor: "#3b82f6" }} />
                    Energy: {row.energyPct}% ({row.energyKwh.toFixed(2)} kWh)
                  </p>
                  <p>
                    <span className="inline-block w-2 h-2 rounded-full mr-1" style={{ backgroundColor: "#38bdf8" }} />
                    Time: {row.timePct}% ({row.timeMin.toFixed(1)} min)
                  </p>
                </div>
              );
            }}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Bar dataKey="% Energy" fill="#3b82f6" isAnimationActive={false} />
          <Bar dataKey="% Time" fill="#38bdf8" isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>

      {/* Table */}
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted-foreground border-b border-border">
            <th className="text-left py-1 font-medium">State</th>
            <th className="text-right py-1 font-medium">Energy (kWh)</th>
            <th className="text-right py-1 font-medium">Energy %</th>
            <th className="text-right py-1 font-medium">Time (min)</th>
            <th className="text-right py-1 font-medium">Time %</th>
          </tr>
        </thead>
        <tbody>
          {chartData.map((row, i) => (
            <tr key={row.state} className="border-b border-border/50">
              <td className="py-1.5 flex items-center gap-2">
                <span
                  className="inline-block w-2.5 h-2.5 rounded-sm flex-shrink-0"
                  style={{ backgroundColor: STATE_CONFIG[i].color }}
                />
                {row.state}
              </td>
              <td className="text-right font-mono">{row.energyKwh.toFixed(2)}</td>
              <td className="text-right font-mono text-muted-foreground">{row.energyPct.toFixed(1)}%</td>
              <td className="text-right font-mono">{row.timeMin.toFixed(1)}</td>
              <td className="text-right font-mono text-muted-foreground">{row.timePct.toFixed(1)}%</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td className="py-1.5">Total</td>
            <td className="text-right font-mono">{breakdown.total.toFixed(2)}</td>
            <td className="text-right font-mono">100%</td>
            <td className="text-right font-mono">{(breakdown.total_time * 60).toFixed(1)}</td>
            <td className="text-right font-mono">100%</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
