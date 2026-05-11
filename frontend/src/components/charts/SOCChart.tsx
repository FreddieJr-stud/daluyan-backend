"use client";

import { memo, useMemo } from "react";
import {
  AreaChart,
  Area,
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

export const SOCChart = memo(function SOCChart({ data, onTimeClick }: Props) {
  const sampled = useMemo(() => {
    const chartData = data.map((row, i) => ({
      originalIdx: i,
      time: new Date(row.timestamp).toLocaleTimeString("en-PH", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      soc: row.soc_percent,
      hv: row.hv_battery_capacity,
    }));
    const step = Math.max(1, Math.floor(chartData.length / 300));
    return chartData.filter((_, i) => i % step === 0);
  }, [data]);

  return (
    <ResponsiveContainer width="100%" height={300}>
      <AreaChart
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
          yAxisId="soc"
          domain={[0, 100]}
          label={{ value: "SOC %", angle: -90, position: "insideLeft", fill: "#d4d4d8" }}
          tick={{ fontSize: 11, fill: "#d4d4d8" }}
        />
        <YAxis
          yAxisId="hv"
          orientation="right"
          label={{ value: "kWh", angle: 90, position: "insideRight", fill: "#d4d4d8" }}
          tick={{ fontSize: 11, fill: "#d4d4d8" }}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#27272a", border: "1px solid #52525b", color: "#fafafa" }}
          labelStyle={{ color: "#fafafa" }}
          itemStyle={{ color: "#fafafa" }}
        />
        <Legend wrapperStyle={{ color: "#d4d4d8" }} />
        <Area yAxisId="soc" type="monotone" dataKey="soc" stroke="#22c55e" fill="#22c55e" fillOpacity={0.15} name="SOC (%)" dot={false} isAnimationActive={false} />
        <Area yAxisId="hv" type="monotone" dataKey="hv" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.1} name="HV Battery (kWh)" dot={false} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
});
