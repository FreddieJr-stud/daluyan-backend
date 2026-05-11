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
  ReferenceArea,
  ResponsiveContainer,
} from "recharts";
import type { TelemetryRow } from "@/lib/api";

interface Props {
  data: TelemetryRow[];
  onTimeClick?: (index: number) => void;
}

export const HeadingChart = memo(function HeadingChart({ data, onTimeClick }: Props) {
  const sampled = useMemo(() => {
    const chartData = data.map((row, i) => {
      const idle = row.speed_over_ground < 0.5;
      return {
        originalIdx: i,
        time: new Date(row.timestamp).toLocaleTimeString("en-PH", {
          hour: "2-digit",
          minute: "2-digit",
        }),
        heading: idle ? null : row.heading,
      };
    });
    const step = Math.max(1, Math.floor(chartData.length / 300));
    return chartData.filter((_, i) => i % step === 0);
  }, [data]);

  return (
    <ResponsiveContainer width="100%" height={200}>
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
          domain={[0, 360]}
          ticks={[0, 90, 180, 270, 360]}
          label={{ value: "deg", angle: -90, position: "insideLeft", fill: "#d4d4d8" }}
          tick={{ fontSize: 11, fill: "#d4d4d8" }}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#27272a", border: "1px solid #52525b", color: "#fafafa" }}
          labelStyle={{ color: "#fafafa" }}
          itemStyle={{ color: "#fafafa" }}
          formatter={(value) => [`${Number(value).toFixed(0)}°`, "Heading"]}
        />
        <Legend wrapperStyle={{ color: "#d4d4d8" }} />
        {/* Downstream heading band (240-320) */}
        <ReferenceArea
          y1={240}
          y2={320}
          fill="#22c55e"
          fillOpacity={0.1}
          label={{ value: "Downstream", fill: "#22c55e", fontSize: 10, position: "insideTopRight" }}
        />
        {/* Upstream heading band (60-160) */}
        <ReferenceArea
          y1={60}
          y2={160}
          fill="#eab308"
          fillOpacity={0.1}
          label={{ value: "Upstream", fill: "#eab308", fontSize: 10, position: "insideTopRight" }}
        />
        <Line
          type="monotone"
          dataKey="heading"
          stroke="#a78bfa"
          name="Heading"
          dot={false}
          strokeWidth={2}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
});
