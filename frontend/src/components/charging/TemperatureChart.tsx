"use client";

import { memo, useMemo } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import type { ChargingTelemetryRow } from "@/lib/api";

interface Props {
  data: ChargingTelemetryRow[];
}

function formatTime(ts: string): string {
  const d = new Date(ts);
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export const TemperatureChart = memo(function TemperatureChart({ data }: Props) {
  const chartData = useMemo(
    () =>
      data
        .filter((r) => r.port_temp_c != null || r.stbd_temp_c != null)
        .map((r) => ({
          time: formatTime(r.timestamp),
          port: r.port_temp_c,
          stbd: r.stbd_temp_c,
        })),
    [data],
  );

  if (chartData.length === 0) {
    return (
      <div className="flex items-center justify-center h-[340px] text-muted-foreground text-sm">
        No temperature data available
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={340}>
      <LineChart data={chartData} margin={{ top: 5, right: 15, bottom: 25, left: 5 }}>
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
          label={{ value: "Temp (°C)", angle: -90, position: "insideLeft", fill: "#9ca3af", fontSize: 11 }}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#1f2937", border: "1px solid #374151", borderRadius: 8, fontSize: 12 }}
          labelStyle={{ color: "#e5e7eb" }}
          formatter={(value: number | undefined) => value != null ? [`${value.toFixed(1)} °C`] : ["—"]}
        />
        <Legend verticalAlign="top" wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
        <Line
          type="monotone"
          dataKey="port"
          name="Port Battery"
          stroke="#ef4444"
          strokeWidth={2}
          dot={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="stbd"
          name="Starboard Battery"
          stroke="#3b82f6"
          strokeWidth={2}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
});
