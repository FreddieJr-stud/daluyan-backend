"use client";

import { memo, useMemo } from "react";
import {
  ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import type { DailyRidershipSummary } from "@/lib/api";

interface Props {
  data: DailyRidershipSummary[];
}

export const DailyRidershipChart = memo(function DailyRidershipChart({ data }: Props) {
  const chartData = useMemo(
    () =>
      data.map((d) => ({
        ...d,
        label: d.date.slice(5), // "MM-DD"
      })),
    [data],
  );

  if (chartData.length === 0) {
    return (
      <div className="flex items-center justify-center h-[340px] text-muted-foreground text-sm">
        No ridership data available
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={340}>
      <ComposedChart data={chartData} margin={{ top: 5, right: 15, bottom: 25, left: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
        <XAxis
          dataKey="label"
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{ value: "Date", position: "insideBottom", offset: -10, fill: "#9ca3af", fontSize: 11 }}
        />
        <YAxis
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{ value: "Passengers", angle: -90, position: "insideLeft", fill: "#9ca3af", fontSize: 11 }}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#1f2937", border: "1px solid #374151", borderRadius: 8, fontSize: 12 }}
          labelStyle={{ color: "#e5e7eb" }}
        />
        <Legend verticalAlign="top" wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
        <Bar
          dataKey="total_boardings"
          name="Boardings"
          fill="#14b8a6"
          isAnimationActive={false}
        />
        <Bar
          dataKey="total_alightings"
          name="Alightings"
          fill="#06b6d4"
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="peak_pob"
          name="Peak POB"
          stroke="#f59e0b"
          strokeWidth={2}
          dot={{ r: 3, fill: "#f59e0b" }}
          isAnimationActive={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
});
