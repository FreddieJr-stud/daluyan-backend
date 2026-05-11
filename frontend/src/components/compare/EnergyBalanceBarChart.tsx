"use client";

import { memo, useMemo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import type { ChargingSession, DailySummary } from "@/lib/api";

interface Props {
  sessions: ChargingSession[];
  dailySummaries: DailySummary[];
}

function formatShortDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export const EnergyBalanceBarChart = memo(function EnergyBalanceBarChart({
  sessions,
  dailySummaries,
}: Props) {
  const chartData = useMemo(() => {
    // Merge all dates from both sources
    const dateSet = new Set<string>();
    for (const s of sessions) dateSet.add(s.date);
    for (const d of dailySummaries) dateSet.add(d.date);

    const dates = Array.from(dateSet).sort();

    // Aggregate energy_added_kwh per date from sessions
    const chargedByDate = new Map<string, number>();
    for (const s of sessions) {
      if (s.energy_added_kwh !== null) {
        chargedByDate.set(
          s.date,
          (chargedByDate.get(s.date) ?? 0) + s.energy_added_kwh,
        );
      }
    }

    // Build lookup for consumed
    const consumedByDate = new Map<string, number>();
    for (const d of dailySummaries) {
      consumedByDate.set(d.date, d.total_soc_energy_kwh);
    }

    return dates.map((date) => ({
      date: formatShortDate(date),
      raw_date: date,
      energy_charged: chargedByDate.has(date)
        ? Number(chargedByDate.get(date)!.toFixed(2))
        : null,
      energy_consumed: consumedByDate.has(date)
        ? Number(consumedByDate.get(date)!.toFixed(2))
        : null,
    }));
  }, [sessions, dailySummaries]);

  if (chartData.length === 0) return null;

  return (
    <ResponsiveContainer width="100%" height={320}>
      <BarChart data={chartData}>
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
        <XAxis
          dataKey="date"
          tick={{ fill: "#9ca3af", fontSize: 10 }}
          angle={chartData.length > 8 ? -35 : 0}
          textAnchor={chartData.length > 8 ? "end" : "middle"}
          height={chartData.length > 8 ? 60 : 30}
          interval={0}
        />
        <YAxis
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{
            value: "Energy (kWh)",
            angle: -90,
            position: "insideLeft",
            fill: "#9ca3af",
            fontSize: 12,
          }}
        />
        <Tooltip
          content={({ label, payload }) => {
            if (!payload || payload.length === 0) return null;
            return (
              <div className="bg-gray-800 border border-gray-700 rounded-lg p-2 text-xs text-gray-200">
                <p className="font-medium mb-1">{label}</p>
                {payload.map((item) => (
                  <p key={String(item.dataKey)} style={{ color: String(item.color) }}>
                    {item.name}:{" "}
                    {item.value !== null && item.value !== undefined
                      ? `${Number(item.value).toFixed(1)} kWh`
                      : "\u2014"}
                  </p>
                ))}
              </div>
            );
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar
          dataKey="energy_charged"
          name="Energy Charged"
          fill="#22c55e"
          radius={[2, 2, 0, 0]}
          isAnimationActive={false}
        />
        <Bar
          dataKey="energy_consumed"
          name="Energy Consumed"
          fill="#ef4444"
          radius={[2, 2, 0, 0]}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
});
