"use client";

import { memo, useMemo } from "react";
import {
  ComposedChart,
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
import {
  buildModeAnalysisData,
  MODE_LABELS,
  MODE_COLORS,
  type MotionMode,
  type ModeChartRow,
} from "@/lib/mode-analysis";

interface SegmentData {
  segment: Segment;
  telemetry: TelemetryRow[];
}

interface Props {
  segmentData: SegmentData[];
  onTimeClick?: (timestamp: number) => void;
}

function formatTs(ts: string): string {
  if (!ts) return "";
  const d = new Date(ts);
  return d.toLocaleTimeString("en-PH", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function CustomTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: ModeChartRow }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  if (row.speed == null) return null;

  return (
    <div
      style={{
        backgroundColor: "#27272a",
        border: "1px solid #52525b",
        color: "#fafafa",
        padding: "8px 12px",
        fontSize: 12,
        lineHeight: 1.6,
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: 2 }}>{row.mode}</div>
      <div>
        <span style={{ color: "#ef4444" }}>Speed:</span> {row.speed.toFixed(1)} kn
      </div>
      <div>
        <span style={{ color: "#3b82f6" }}>Power:</span> {row.power?.toFixed(1)} kW
      </div>
      <div style={{ color: "#a1a1aa" }}>{formatTs(row.originalTs)}</div>
    </div>
  );
}

export const ModeAnalysisChart = memo(function ModeAnalysisChart({
  segmentData,
  onTimeClick,
}: Props) {
  const { chartData, boundaries, sectionRanges, ticks } = useMemo(
    () => buildModeAnalysisData(segmentData),
    [segmentData]
  );

  if (chartData.length === 0) return null;

  const maxMin = ticks.length > 0 ? ticks[ticks.length - 1] : 0;
  const chartLeft = 8;
  const chartRight = 89; // account for right Y-axis width
  const chartWidth = chartRight - chartLeft;

  const labelPositions = sectionRanges
    .filter((s) => s.endMin > s.startMin)
    .map((s) => {
      const midMin = (s.startMin + s.endMin) / 2;
      const pct = chartLeft + (midMin / (maxMin || 1)) * chartWidth;
      return { pct, mode: s.mode };
    });

  return (
    <div className="relative">
      {labelPositions.map((lp, i) => (
        <div
          key={`label-${i}`}
          data-chart-label
          data-label-text={MODE_LABELS[lp.mode]}
          data-label-color={MODE_COLORS[lp.mode]}
          className="absolute z-10 pointer-events-none font-bold text-xs"
          style={{
            left: `${lp.pct}%`,
            top: 4,
            transform: "translateX(-50%)",
            color: MODE_COLORS[lp.mode],
          }}
        >
          {MODE_LABELS[lp.mode]}
        </div>
      ))}
      <ResponsiveContainer width="100%" height={320}>
        <ComposedChart
          data={chartData}
          onClick={(state) => {
            if (onTimeClick && state?.activeTooltipIndex != null) {
              const pt = chartData[state.activeTooltipIndex as number];
              if (pt?.originalTs) onTimeClick(new Date(pt.originalTs).getTime());
            }
          }}
          style={{ cursor: onTimeClick ? "crosshair" : undefined }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#444" />
          <XAxis
            dataKey="min"
            tick={{ fontSize: 11, fill: "#d4d4d8" }}
            label={{
              value: "Cumulative Time (Minutes)",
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
          <Tooltip content={<CustomTooltip />} />
          <Legend wrapperStyle={{ color: "#d4d4d8" }} />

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

          <Line
            yAxisId="speed"
            type="monotone"
            dataKey="speed"
            stroke="#ef4444"
            name="Speed (KN)"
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
            name="Power (KW)"
            dot={false}
            strokeWidth={1.5}
            connectNulls={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
});
