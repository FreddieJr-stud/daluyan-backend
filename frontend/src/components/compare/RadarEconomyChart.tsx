"use client";

import { memo, useMemo } from "react";
import {
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
  Radar, ResponsiveContainer, Tooltip, Legend,
} from "recharts";
import type { DailySummary } from "@/lib/api";

interface Props {
  summaries: DailySummary[];
}

function formatShortDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export const RadarEconomyChart = memo(function RadarEconomyChart({ summaries }: Props) {
  const data = useMemo(() =>
    summaries.map((s) => {
      const ds = s.avg_downstream_economy ?? 0;
      const us = s.avg_upstream_economy ?? 0;
      return {
        date: formatShortDate(s.date),
        downstream: ds,
        upstream: us,
        average: (us + ds) / 2,
      };
    }),
    [summaries]
  );

  if (data.length === 0) return null;

  return (
    <ResponsiveContainer width="100%" height={450}>
      <RadarChart data={data}>
        <PolarGrid stroke="#374151" />
        <PolarAngleAxis dataKey="date" tick={{ fill: "#9ca3af", fontSize: 11 }} />
        <PolarRadiusAxis domain={[0, 5]} tick={{ fill: "#6b7280", fontSize: 10 }} />
        <Radar
          name="Upstream (kWh/km)"
          dataKey="upstream"
          stroke="#ef4444"
          fill="#ef4444"
          fillOpacity={0.5}
          isAnimationActive={false}
        />
        <Radar
          name="Downstream (kWh/km)"
          dataKey="downstream"
          stroke="#3b82f6"
          fill="#3b82f6"
          fillOpacity={0.5}
          isAnimationActive={false}
        />
        <Radar
          name="Average (kWh/km)"
          dataKey="average"
          stroke="#ffffff"
          fill="none"
          strokeDasharray="5 5"
          isAnimationActive={false}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#1f2937", border: "1px solid #374151", borderRadius: 8 }}
          labelStyle={{ color: "#f3f4f6" }}
          itemStyle={{ color: "#d1d5db" }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
      </RadarChart>
    </ResponsiveContainer>
  );
});
