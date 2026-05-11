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
  ResponsiveContainer,
} from "recharts";
import type { TelemetryRow } from "@/lib/api";

interface Props {
  data: TelemetryRow[];
  onTimeClick?: (index: number) => void;
}

export const PowerChart = memo(function PowerChart({ data, onTimeClick }: Props) {
  const { sampled, step } = useMemo(() => {
    const chartData = data.map((row, i) => {
      const idle = row.speed_over_ground < 0.5;
      return {
        originalIdx: i,
        time: new Date(row.timestamp).toLocaleTimeString("en-PH", {
          hour: "2-digit",
          minute: "2-digit",
        }),
        combined: idle ? null : row.motor_power_combined,
        port: idle ? null : row.port_motor_power,
        stbd: idle ? null : row.stbd_motor_power,
      };
    });
    const s = Math.max(1, Math.floor(chartData.length / 300));
    return { sampled: chartData.filter((_, i) => i % s === 0), step: s };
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
          label={{ value: "kW", angle: -90, position: "insideLeft", fill: "#d4d4d8" }}
          tick={{ fontSize: 11, fill: "#d4d4d8" }}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#27272a", border: "1px solid #52525b", color: "#fafafa" }}
          labelStyle={{ color: "#fafafa" }}
          itemStyle={{ color: "#fafafa" }}
        />
        <Legend wrapperStyle={{ color: "#d4d4d8" }} />
        <Line type="monotone" dataKey="combined" stroke="#3b82f6" name="Combined" dot={false} strokeWidth={2} isAnimationActive={false} />
        <Line type="monotone" dataKey="port" stroke="#22c55e" name="Port" dot={false} strokeWidth={1} isAnimationActive={false} />
        <Line type="monotone" dataKey="stbd" stroke="#f59e0b" name="Starboard" dot={false} strokeWidth={1} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
});
