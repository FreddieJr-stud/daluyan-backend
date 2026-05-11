"use client";

import { memo, useMemo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import type { MotionStateEnergy } from "@/lib/api";

interface Props {
  motionData: MotionStateEnergy[];
  direction: "downstream" | "upstream";
}

function formatShortDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

interface BarRow {
  date: string;
  label: string;
  Forward: number;
  Maneuvering: number;
  Reversing: number;
  Neutral: number;
}

const COLORS = {
  Forward: "#3b82f6",
  Maneuvering: "#f97316",
  Reversing: "#ef4444",
  Neutral: "#86efac",
};

export const EnergyDistributionChart = memo(function EnergyDistributionChart({
  motionData,
  direction,
}: Props) {
  const { chartData, pctLabels } = useMemo(() => {
    // Filter by direction
    const filtered = motionData.filter(
      (m) => m.direction.toLowerCase() === direction,
    );

    // Aggregate by date
    const byDate = new Map<
      string,
      { fwd: number; man: number; rev: number; neu: number }
    >();

    for (const m of filtered) {
      if (!byDate.has(m.date)) {
        byDate.set(m.date, { fwd: 0, man: 0, rev: 0, neu: 0 });
      }
      const e = byDate.get(m.date)!;
      e.fwd += m.forward_kwh;
      e.man += m.maneuvering_kwh;
      e.rev += m.reversing_kwh ?? 0;
      e.neu += m.stopped_kwh;
    }

    const sortedDates = Array.from(byDate.keys()).sort();

    const chartData: BarRow[] = sortedDates.map((date) => {
      const v = byDate.get(date)!;
      return {
        date,
        label: formatShortDate(date),
        Forward: Number(v.fwd.toFixed(2)),
        Maneuvering: Number(v.man.toFixed(2)),
        Reversing: Number(v.rev.toFixed(2)),
        Neutral: Number(v.neu.toFixed(2)),
      };
    });

    // Compute overall percentages for legend
    let totalFwd = 0, totalMan = 0, totalRev = 0, totalNeu = 0;
    for (const v of byDate.values()) {
      totalFwd += v.fwd;
      totalMan += v.man;
      totalRev += v.rev;
      totalNeu += v.neu;
    }
    const grand = totalFwd + totalMan + totalRev + totalNeu;
    const pct = (v: number) => (grand > 0 ? ((v / grand) * 100).toFixed(1) : "0.0");

    const pctLabels = {
      Forward: pct(totalFwd),
      Maneuvering: pct(totalMan),
      Reversing: pct(totalRev),
      Neutral: pct(totalNeu),
    };

    return { chartData, pctLabels };
  }, [motionData, direction]);

  if (chartData.length === 0) return null;

  const dirLabel = direction === "downstream" ? "Downstream" : "Upstream";

  return (
    <ResponsiveContainer width="100%" height={380}>
      <BarChart data={chartData} margin={{ left: 10, right: 20, top: 10, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
        <XAxis
          dataKey="label"
          tick={{ fill: "#d1d5db", fontSize: 11 }}
          axisLine={{ stroke: "#4b5563" }}
          tickLine={false}
          angle={-45}
          textAnchor="end"
          height={60}
        />
        <YAxis
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          tickFormatter={(v: number) => `${v}`}
          axisLine={{ stroke: "#4b5563" }}
          tickLine={{ stroke: "#4b5563" }}
          label={{
            value: "ENERGY (kWh)",
            angle: -90,
            position: "insideLeft",
            fill: "#9ca3af",
            fontSize: 11,
          }}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "#1f2937",
            border: "1px solid #374151",
            borderRadius: 8,
          }}
          labelStyle={{ color: "#f3f4f6", fontWeight: 600 }}
          itemStyle={{ color: "#d1d5db" }}
          formatter={(value?: number, name?: string) =>
            value != null ? [`${value.toFixed(2)} kWh`, name ?? ""] : [""]
          }
          labelFormatter={(label) => `${String(label)} — ${dirLabel}`}
        />
        <Legend
          wrapperStyle={{ fontSize: 12 }}
          formatter={(value: string) => {
            const key = value as keyof typeof pctLabels;
            return `${value} ${pctLabels[key]}%`;
          }}
        />
        <Bar
          dataKey="Forward"
          stackId="a"
          fill={COLORS.Forward}
          isAnimationActive={false}
        />
        <Bar
          dataKey="Maneuvering"
          stackId="a"
          fill={COLORS.Maneuvering}
          isAnimationActive={false}
        />
        <Bar
          dataKey="Reversing"
          stackId="a"
          fill={COLORS.Reversing}
          isAnimationActive={false}
        />
        <Bar
          dataKey="Neutral"
          stackId="a"
          fill={COLORS.Neutral}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
});
