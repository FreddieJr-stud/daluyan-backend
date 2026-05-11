"use client";

import { memo, useMemo } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import type { ChargingSession } from "@/lib/api";

interface Props {
  sessions: ChargingSession[];
}

function formatShortDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export const SoHTrendChart = memo(function SoHTrendChart({ sessions }: Props) {
  const chartData = useMemo(() => {
    // Filter sessions with at least one non-null SoH
    const valid = sessions.filter(
      (s) => s.port_soh !== null || s.stbd_soh !== null,
    );
    if (valid.length === 0) return [];

    // Group by date and average if multiple sessions per date
    const byDate = new Map<string, { portVals: number[]; stbdVals: number[] }>();
    for (const s of valid) {
      if (!byDate.has(s.date)) byDate.set(s.date, { portVals: [], stbdVals: [] });
      const entry = byDate.get(s.date)!;
      if (s.port_soh !== null) entry.portVals.push(s.port_soh);
      if (s.stbd_soh !== null) entry.stbdVals.push(s.stbd_soh);
    }

    return Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, { portVals, stbdVals }]) => ({
        date: formatShortDate(date),
        port_soh:
          portVals.length > 0
            ? Number((portVals.reduce((a, b) => a + b, 0) / portVals.length).toFixed(2))
            : null,
        stbd_soh:
          stbdVals.length > 0
            ? Number((stbdVals.reduce((a, b) => a + b, 0) / stbdVals.length).toFixed(2))
            : null,
      }));
  }, [sessions]);

  if (chartData.length === 0) return null;

  return (
    <ResponsiveContainer width="100%" height={320}>
      <LineChart data={chartData}>
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
        <XAxis
          dataKey="date"
          tick={{ fill: "#9ca3af", fontSize: 10 }}
          interval={Math.max(0, Math.floor(chartData.length / 15))}
        />
        <YAxis
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{
            value: "SoH (%)",
            angle: -90,
            position: "insideLeft",
            fill: "#9ca3af",
            fontSize: 12,
          }}
        />
        <Tooltip
          content={({ label, payload }) => {
            if (!payload || payload.length === 0) return null;
            const items = payload.filter(
              (p) => p.value !== null && p.value !== undefined,
            );
            if (items.length === 0) return null;
            return (
              <div className="bg-gray-800 border border-gray-700 rounded-lg p-2 text-xs text-gray-200">
                <p className="font-medium mb-1">{label}</p>
                {items.map((item) => (
                  <p key={String(item.dataKey)} style={{ color: String(item.color) }}>
                    {item.name}: {Number(item.value).toFixed(2)}%
                  </p>
                ))}
              </div>
            );
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line
          type="monotone"
          dataKey="port_soh"
          name="Port SoH"
          stroke="#ef4444"
          strokeWidth={2}
          dot={{ r: 3 }}
          connectNulls
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="stbd_soh"
          name="Stbd SoH"
          stroke="#3b82f6"
          strokeWidth={2}
          dot={{ r: 3 }}
          connectNulls
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
});
