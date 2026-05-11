"use client";

import { memo, useMemo } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
} from "recharts";
import type { TelemetryRow, Segment } from "@/lib/api";

interface SegmentData {
  segment: Segment;
  telemetry: TelemetryRow[];
}

interface Props {
  segmentData: SegmentData[];
  onTimeClick?: (timestamp: number) => void;
}

/**
 * Combined Speed + Power chart:
 * - X axis: cumulative trip minutes (docked time between trips is collapsed)
 * - Left Y axis: Speed (KN) — red lines
 * - Right Y axis: Power (KW) — blue lines
 * - Vertical dotted lines separate downstream / upstream segments
 * - "DOWNSTREAM" / "UPSTREAM" labels centered over each direction section
 */
export const SpeedPowerChart = memo(function SpeedPowerChart({
  segmentData,
  onTimeClick,
}: Props) {
  const { chartData, boundaries, dirSections, ticks } = useMemo(() => {
    if (segmentData.length === 0)
      return { chartData: [], boundaries: [], dirSections: [], ticks: [] };

    const rows: Record<string, unknown>[] = [];
    const bnd: { min: number }[] = [];

    const segRanges: { direction: string; startMin: number; endMin: number }[] = [];
    let cumulativeMin = 0;

    for (let segIdx = 0; segIdx < segmentData.length; segIdx++) {
      const { segment, telemetry } = segmentData[segIdx];
      if (telemetry.length === 0) continue;

      const sorted = [...telemetry].sort(
        (a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      );

      const segT0 = new Date(sorted[0].timestamp).getTime();

      const step = Math.max(
        1,
        Math.floor(sorted.length / (600 / Math.max(1, segmentData.length)))
      );
      const sampled = sorted.filter((_, i) => i % step === 0);

      if (segIdx > 0 && rows.length > 0) {
        const prevDir = segmentData[segIdx - 1].segment.direction;

        rows.push({
          min: cumulativeMin + 0.5,
          ts: 0,
          speed: null,
          power: null,
        });

        if (segment.direction !== prevDir) {
          bnd.push({ min: cumulativeMin + 1 });
        }

        cumulativeMin += 1;
      }

      const segStartMin = cumulativeMin;

      for (const row of sampled) {
        const rowTs = new Date(row.timestamp).getTime();
        const minWithinSeg = (rowTs - segT0) / 60000;
        const min = Math.round((cumulativeMin + minWithinSeg) * 10) / 10;

        rows.push({
          min,
          ts: rowTs,
          speed: row.speed_over_ground,
          power: row.motor_power_combined,
        });
      }

      const segDurationMin =
        (new Date(sorted[sorted.length - 1].timestamp).getTime() - segT0) /
        60000;
      cumulativeMin += segDurationMin;

      segRanges.push({
        direction: segment.direction,
        startMin: segStartMin,
        endMin: cumulativeMin,
      });
    }

    // Merge consecutive segments of same direction
    const sections: { direction: string; startMin: number; endMin: number }[] = [];
    for (const range of segRanges) {
      const last = sections[sections.length - 1];
      if (last && last.direction === range.direction) {
        last.endMin = range.endMin;
      } else {
        sections.push({ ...range });
      }
    }

    // Add dashed bridge data at segment gaps
    for (let i = 1; i < rows.length - 1; i++) {
      if (rows[i].speed === null && rows[i].power === null && rows[i].ts === 0) {
        const prev = rows[i - 1];
        const next = rows[i + 1];
        const ps = prev.speed as number | null;
        const ns = next.speed as number | null;
        const pp = prev.power as number | null;
        const np = next.power as number | null;
        if (ps != null && ns != null) {
          prev.speedBridge = ps;
          rows[i].speedBridge = (ps + ns) / 2;
          next.speedBridge = ns;
        }
        if (pp != null && np != null) {
          prev.powerBridge = pp;
          rows[i].powerBridge = (pp + np) / 2;
          next.powerBridge = np;
        }
      }
    }

    // Ticks every 5 minutes
    const maxMin =
      rows.length > 0
        ? Math.max(
            ...rows
              .filter((r) => r.min != null)
              .map((r) => r.min as number)
          )
        : 0;
    const tickArr: number[] = [];
    for (let t = 0; t <= maxMin; t += 5) {
      tickArr.push(t);
    }

    return {
      chartData: rows,
      boundaries: bnd,
      dirSections: sections,
      ticks: tickArr,
    };
  }, [segmentData]);

  if (chartData.length === 0) return null;

  // Compute label positions as percentages for CSS overlay
  const maxMin = ticks.length > 0 ? ticks[ticks.length - 1] : 0;
  const chartLeft = 8;
  const chartRight = 95;
  const chartWidth = chartRight - chartLeft;

  const labelPositions = dirSections.map((s) => {
    const midMin = (s.startMin + s.endMin) / 2;
    const pct = chartLeft + (midMin / (maxMin || 1)) * chartWidth;
    return { pct, direction: s.direction };
  });

  return (
    <div className="relative">
      {/* Direction labels — CSS overlay with data attributes for export */}
      {labelPositions.map((lp, i) => (
        <div
          key={`label-${i}`}
          data-chart-label
          data-label-text={lp.direction === "downstream" ? "DOWNSTREAM" : "UPSTREAM"}
          data-label-color={lp.direction === "downstream" ? "#22c55e" : "#eab308"}
          className="absolute z-10 pointer-events-none font-bold text-xs"
          style={{
            left: `${lp.pct}%`,
            top: 4,
            transform: "translateX(-50%)",
            color: lp.direction === "downstream" ? "#22c55e" : "#eab308",
          }}
        >
          {lp.direction === "downstream" ? "DOWNSTREAM" : "UPSTREAM"}
        </div>
      ))}
      <ResponsiveContainer width="100%" height={320}>
        <LineChart
          data={chartData}
          onClick={(state) => {
            if (onTimeClick && state?.activeTooltipIndex != null) {
              const pt = chartData[state.activeTooltipIndex as number];
              if (pt?.ts) onTimeClick(pt.ts as number);
            }
          }}
          style={{ cursor: onTimeClick ? "crosshair" : undefined }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#444" />
          <XAxis
            dataKey="min"
            tick={{ fontSize: 11, fill: "#d4d4d8" }}
            label={{
              value: "TIME (Minutes)",
              position: "insideBottom",
              offset: -2,
              fill: "#d4d4d8",
              fontSize: 12,
            }}
            type="number"
            domain={[0, "dataMax"]}
            ticks={ticks}
          />
          <YAxis
            yAxisId="speed"
            orientation="left"
            label={{
              value: "Speed (KN)",
              angle: -90,
              position: "insideLeft",
              fill: "#ef4444",
              fontSize: 12,
            }}
            tick={{ fontSize: 11, fill: "#ef4444" }}
            domain={[0, 16]}
            ticks={[0, 2, 4, 6, 8, 10, 12, 14, 16]}
          />
          <YAxis
            yAxisId="power"
            orientation="right"
            label={{
              value: "Power (KW)",
              angle: 90,
              position: "insideRight",
              fill: "#3b82f6",
              fontSize: 12,
            }}
            tick={{ fontSize: 11, fill: "#3b82f6" }}
            domain={[0, "auto"]}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "#27272a",
              border: "1px solid #52525b",
              color: "#fafafa",
            }}
            labelStyle={{ color: "#fafafa" }}
            labelFormatter={(v) => `${Number(v).toFixed(0)} min`}
            formatter={(value: unknown, name?: string) => {
              const v = Number(value);
              if (name === "Speed") return [`${v.toFixed(1)} kn`, name];
              return [`${v.toFixed(1)} kW`, name ?? ""];
            }}
          />
          <Legend wrapperStyle={{ color: "#d4d4d8" }} />

          {/* Direction boundary lines */}
          {boundaries.map((b, i) => (
            <ReferenceLine
              key={`bnd-${i}`}
              x={b.min}
              yAxisId="speed"
              stroke="#d4d4d8"
              strokeDasharray="6 4"
              strokeWidth={2}
            />
          ))}

          {/* Dashed bridge lines across segment gaps (rendered first = underneath) */}
          <Line
            yAxisId="speed"
            type="monotone"
            dataKey="speedBridge"
            stroke="#ef4444"
            dot={false}
            strokeWidth={1.5}
            strokeDasharray="6 4"
            opacity={0.4}
            connectNulls={false}
            isAnimationActive={false}
            legendType="none"
          />
          <Line
            yAxisId="power"
            type="monotone"
            dataKey="powerBridge"
            stroke="#3b82f6"
            dot={false}
            strokeWidth={1.5}
            strokeDasharray="6 4"
            opacity={0.4}
            connectNulls={false}
            isAnimationActive={false}
            legendType="none"
          />

          {/* Solid segment lines (on top) */}
          <Line
            yAxisId="speed"
            type="monotone"
            dataKey="speed"
            stroke="#ef4444"
            name="Speed"
            dot={false}
            strokeWidth={1.5}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            yAxisId="power"
            type="monotone"
            dataKey="power"
            stroke="#3b82f6"
            name="Power"
            dot={false}
            strokeWidth={1.5}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
});
