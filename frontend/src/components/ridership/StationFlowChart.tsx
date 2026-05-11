"use client";

import { memo, useMemo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend, Cell, LabelList,
} from "recharts";
import type { StationRidershipSummary } from "@/lib/api";

interface Props {
  data: StationRidershipSummary[];
}

export const StationFlowChart = memo(function StationFlowChart({ data }: Props) {
  const chartData = useMemo(
    () =>
      [...data]
        .sort((a, b) => b.total_loading - a.total_loading)
        .map((d) => ({
          station: d.station,
          loading: d.total_loading,
          unloading: -d.total_unloading, // negative for left-side bars
          net_flow: d.net_flow,
        })),
    [data],
  );

  if (chartData.length === 0) {
    return (
      <div className="flex items-center justify-center h-[340px] text-muted-foreground text-sm">
        No station data available
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={340}>
      <BarChart
        data={chartData}
        layout="vertical"
        margin={{ top: 5, right: 30, bottom: 5, left: 70 }}
      >
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" horizontal={false} />
        <XAxis
          type="number"
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{ value: "Passengers", position: "insideBottom", offset: -2, fill: "#9ca3af", fontSize: 11 }}
        />
        <YAxis
          type="category"
          dataKey="station"
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          width={65}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#1f2937", border: "1px solid #374151", borderRadius: 8, fontSize: 12 }}
          formatter={(value: number | undefined, name: string | undefined) => [
            Math.abs(value ?? 0),
            name === "unloading" ? "Alighting" : "Boarding",
          ]}
        />
        <Legend
          verticalAlign="top"
          align="center"
          wrapperStyle={{ fontSize: 12, paddingBottom: 8, width: "100%", textAlign: "center" }}
          formatter={(value) => (value === "unloading" ? "Alighting" : "Boarding")}
        />
        <Bar dataKey="loading" fill="#14b8a6" isAnimationActive={false}>
          <LabelList
            dataKey="net_flow"
            position="right"
            fill="#9ca3af"
            fontSize={10}
            formatter={(v) => (Number(v) > 0 ? `+${v}` : `${v}`)}
          />
        </Bar>
        <Bar dataKey="unloading" fill="#06b6d4" isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
});
