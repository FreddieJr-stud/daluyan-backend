"use client";

import { memo, useMemo } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import type { ChargingTelemetryRow } from "@/lib/api";

interface Props {
  telemetryByDate: Record<string, ChargingTelemetryRow[]>;
  dateColorMap: Record<string, string>;
}

function formatShortDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export const ChargingPowerOverlay = memo(function ChargingPowerOverlay({
  telemetryByDate,
  dateColorMap,
}: Props) {
  const { chartData, dateKeys } = useMemo(() => {
    const dateKeys = Object.keys(telemetryByDate).sort();
    if (dateKeys.length === 0) return { chartData: [], dateKeys: [] };

    // For each date, compute minutes since first timestamp and extract power
    const byDate = new Map<string, { minute: number; power: number }[]>();

    for (const date of dateKeys) {
      const rows = telemetryByDate[date];
      if (!rows || rows.length === 0) continue;

      const sorted = [...rows].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      );
      const t0 = new Date(sorted[0].timestamp).getTime();

      const points: { minute: number; power: number }[] = [];
      for (const row of sorted) {
        if (row.charger_power_kw === null) continue;
        const minute = Math.round(
          (new Date(row.timestamp).getTime() - t0) / 60000,
        );
        points.push({ minute, power: row.charger_power_kw });
      }
      if (points.length > 0) byDate.set(date, points);
    }

    // Build pivot table: one row per distinct minute across all dates
    const allMinutes = new Set<number>();
    for (const points of byDate.values()) {
      for (const p of points) allMinutes.add(p.minute);
    }

    const sortedMinutes = Array.from(allMinutes).sort((a, b) => a - b);

    // Pre-index each date's data by minute for quick lookup
    const dateMinuteMap = new Map<string, Map<number, number>>();
    for (const [date, points] of byDate) {
      const mm = new Map<number, number>();
      for (const p of points) mm.set(p.minute, p.power);
      dateMinuteMap.set(date, mm);
    }

    const activeDateKeys = dateKeys.filter((d) => byDate.has(d));

    const chartData = sortedMinutes.map((minute) => {
      const row: Record<string, number | null> = { minute };
      for (const date of activeDateKeys) {
        const mm = dateMinuteMap.get(date);
        row[date] = mm?.get(minute) ?? null;
      }
      return row;
    });

    return { chartData, dateKeys: activeDateKeys };
  }, [telemetryByDate]);

  if (chartData.length === 0 || dateKeys.length === 0) return null;

  return (
    <ResponsiveContainer width="100%" height={360}>
      <LineChart data={chartData}>
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
        <XAxis
          dataKey="minute"
          tick={{ fill: "#9ca3af", fontSize: 10 }}
          label={{
            value: "Minutes Since Start",
            position: "insideBottom",
            offset: -5,
            fill: "#9ca3af",
            fontSize: 12,
          }}
        />
        <YAxis
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{
            value: "Power (kW)",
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
                <p className="font-medium mb-1">Minute {label}</p>
                {items.map((item) => (
                  <p key={String(item.dataKey)} style={{ color: String(item.color) }}>
                    {formatShortDate(String(item.dataKey))}:{" "}
                    {Number(item.value).toFixed(1)} kW
                  </p>
                ))}
              </div>
            );
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {dateKeys.map((date) => (
          <Line
            key={date}
            type="monotone"
            dataKey={date}
            name={formatShortDate(date)}
            stroke={dateColorMap[date] ?? "#9ca3af"}
            strokeWidth={1.5}
            dot={false}
            connectNulls
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
});
