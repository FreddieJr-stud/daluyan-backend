"use client";

import { memo, useMemo } from "react";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer,
} from "recharts";
import type { ChargingTelemetryRow } from "@/lib/api";

interface Props {
  data: ChargingTelemetryRow[];
}

function formatTime(ts: string): string {
  const d = new Date(ts);
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export const SocCurveChart = memo(function SocCurveChart({ data }: Props) {
  const chartData = useMemo(
    () =>
      data
        .filter((r) => r.soc_percent != null)
        .map((r) => ({
          time: formatTime(r.timestamp),
          soc: r.soc_percent,
        })),
    [data],
  );

  if (chartData.length === 0) {
    return (
      <div className="flex items-center justify-center h-[340px] text-muted-foreground text-sm">
        No SOC data available
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={340}>
      <AreaChart data={chartData} margin={{ top: 5, right: 15, bottom: 25, left: 5 }}>
        <defs>
          <linearGradient id="socGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#22c55e" stopOpacity={0.4} />
            <stop offset="95%" stopColor="#22c55e" stopOpacity={0.05} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
        <XAxis
          dataKey="time"
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{ value: "Time", position: "insideBottom", offset: -10, fill: "#9ca3af", fontSize: 11 }}
          interval="preserveStartEnd"
          minTickGap={40}
        />
        <YAxis
          domain={[0, 100]}
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{ value: "SOC %", angle: -90, position: "insideLeft", fill: "#9ca3af", fontSize: 11 }}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#1f2937", border: "1px solid #374151", borderRadius: 8, fontSize: 12 }}
          labelStyle={{ color: "#e5e7eb" }}
          formatter={(value: number | undefined) => value != null ? [`${value.toFixed(1)}%`, "SOC"] : ["—", "SOC"]}
        />
        <Area
          type="monotone"
          dataKey="soc"
          stroke="#22c55e"
          strokeWidth={2}
          fill="url(#socGradient)"
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
});
