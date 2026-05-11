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

function getPowerColor(kw: number): string {
  if (kw >= 9) return "#f59e0b";   // full (~11 kW) — amber
  if (kw >= 4) return "#3b82f6";   // medium (~5.5 kW) — blue
  return "#06b6d4";                  // low (~3.6 kW) — cyan
}

export const PowerTimelineChart = memo(function PowerTimelineChart({ data }: Props) {
  const chartData = useMemo(
    () =>
      data.map((r) => ({
        time: formatTime(r.timestamp),
        power: r.charger_power_kw ?? 0,
      })),
    [data],
  );

  // Determine dominant power tier for gradient color
  const avgPower = useMemo(() => {
    const vals = chartData.filter((d) => d.power > 0).map((d) => d.power);
    return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  }, [chartData]);

  const color = getPowerColor(avgPower);

  if (chartData.length === 0) {
    return (
      <div className="flex items-center justify-center h-[340px] text-muted-foreground text-sm">
        No power data available
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={340}>
      <AreaChart data={chartData} margin={{ top: 5, right: 15, bottom: 25, left: 5 }}>
        <defs>
          <linearGradient id="powerGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={color} stopOpacity={0.4} />
            <stop offset="95%" stopColor={color} stopOpacity={0.05} />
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
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{ value: "Power (kW)", angle: -90, position: "insideLeft", fill: "#9ca3af", fontSize: 11 }}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#1f2937", border: "1px solid #374151", borderRadius: 8, fontSize: 12 }}
          labelStyle={{ color: "#e5e7eb" }}
          formatter={(value: number | undefined) => value != null ? [`${value.toFixed(2)} kW`, "Power"] : ["—", "Power"]}
        />
        <Area
          type="stepAfter"
          dataKey="power"
          stroke={color}
          strokeWidth={2}
          fill="url(#powerGradient)"
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
});
