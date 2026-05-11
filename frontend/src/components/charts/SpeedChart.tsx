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
import type { TelemetryRow } from "@/lib/api";

interface Props {
  data: TelemetryRow[];
  onTimeClick?: (index: number) => void;
}

export const SpeedChart = memo(function SpeedChart({ data, onTimeClick }: Props) {
  const { sampled, avgSpeed, maxSpeed } = useMemo(() => {
    const chartData = data.map((row, i) => {
      const idle = row.speed_over_ground < 0.5;
      return {
        originalIdx: i,
        time: new Date(row.timestamp).toLocaleTimeString("en-PH", {
          hour: "2-digit",
          minute: "2-digit",
        }),
        speed: idle ? null : row.speed_over_ground,
      };
    });
    const step = Math.max(1, Math.floor(chartData.length / 300));
    const s = chartData.filter((_, i) => i % step === 0);

    const speeds = data
      .filter((r) => r.speed_over_ground >= 0.5)
      .map((r) => r.speed_over_ground);
    const avg = speeds.length > 0 ? speeds.reduce((a, b) => a + b, 0) / speeds.length : 0;
    const max = speeds.length > 0 ? Math.max(...speeds) : 0;

    return { sampled: s, avgSpeed: avg, maxSpeed: max };
  }, [data]);

  return (
    <ResponsiveContainer width="100%" height={300}>
      <LineChart
        data={sampled}
        onClick={(state) => {
          if (onTimeClick && state?.activeTooltipIndex != null) {
            const idx = sampled[state.activeTooltipIndex as number]?.originalIdx;
            if (idx != null) onTimeClick(idx);
          }
        }}
        style={{ cursor: onTimeClick ? "crosshair" : undefined }}
      >
        <CartesianGrid strokeDasharray="3 3" stroke="#444" />
        <XAxis dataKey="time" tick={{ fontSize: 11, fill: "#d4d4d8" }} interval="preserveStartEnd" />
        <YAxis
          domain={[0, "auto"]}
          label={{ value: "knots", angle: -90, position: "insideLeft", fill: "#d4d4d8" }}
          tick={{ fontSize: 11, fill: "#d4d4d8" }}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#27272a", border: "1px solid #52525b", color: "#fafafa" }}
          labelStyle={{ color: "#fafafa" }}
          itemStyle={{ color: "#fafafa" }}
        />
        <Legend wrapperStyle={{ color: "#d4d4d8" }} />
        <ReferenceLine
          y={avgSpeed}
          stroke="#f59e0b"
          strokeDasharray="5 5"
          label={{ value: `Avg ${avgSpeed.toFixed(1)}`, fill: "#f59e0b", fontSize: 11 }}
        />
        <ReferenceLine
          y={maxSpeed}
          stroke="#ef4444"
          strokeDasharray="3 3"
          label={{ value: `Max ${maxSpeed.toFixed(0)}`, fill: "#ef4444", fontSize: 11 }}
        />
        <Line type="monotone" dataKey="speed" stroke="#3b82f6" name="SOG (kn)" dot={false} strokeWidth={2} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
});
