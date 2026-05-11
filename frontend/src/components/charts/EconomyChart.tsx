"use client";

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  Cell,
} from "recharts";
import type { Segment } from "@/lib/api";

interface Props {
  segments: Segment[];
}

export function EconomyChart({ segments }: Props) {
  const chartData = segments
    .filter((s) => s.energy_economy_kwh_per_km != null && s.energy_economy_kwh_per_km > 0)
    .map((s) => ({
      name: `${s.departure_station.slice(0, 3)}-${s.arrival_station.slice(0, 3)}`,
      economy: Number(s.energy_economy_kwh_per_km?.toFixed(2)),
      direction: s.direction,
    }));

  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={chartData}>
        <CartesianGrid strokeDasharray="3 3" stroke="#444" />
        <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#d4d4d8" }} />
        <YAxis
          label={{ value: "kWh/km", angle: -90, position: "insideLeft", fill: "#d4d4d8" }}
          tick={{ fontSize: 11, fill: "#d4d4d8" }}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#27272a", border: "1px solid #52525b", color: "#fafafa" }}
          labelStyle={{ color: "#fafafa" }}
          itemStyle={{ color: "#fafafa" }}
        />
        <Legend wrapperStyle={{ color: "#d4d4d8" }} />
        <Bar dataKey="economy" name="Energy Economy" isAnimationActive={false}>
          {chartData.map((entry, i) => (
            <Cell
              key={i}
              fill={entry.direction === "downstream" ? "#22c55e" : "#eab308"}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
