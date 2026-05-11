"use client";

import { memo, useMemo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend, Cell,
} from "recharts";
import type { MotionStateEnergy } from "@/lib/api";

interface Props {
  motionData: MotionStateEnergy[];
}

function formatShortDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function pct(value: number, total: number): number {
  if (total <= 0) return 0;
  return Number(((value / total) * 100).toFixed(1));
}

interface RowData {
  label: string;
  date: string;
  type: "Energy" | "Time";
  Forward: number;
  Maneuvering: number;
  Reversing: number;
  Stopped: number;
  rawForward: number;
  rawManeuvering: number;
  rawReversing: number;
  rawStopped: number;
  rawTotal: number;
  unit: string;
}

/* Custom X-axis tick: date on top line, type icon + label below */
function CustomXTick(props: { x: number; y: number; payload: { value: string } }) {
  const { x, y, payload } = props;
  const label = payload.value;

  const parts = label.split(" | ");
  const datePart = parts[0] || "";
  const typePart = parts[1] || "";

  const typeColor = typePart === "Energy" ? "#f97316" : "#38bdf8";
  const typeIcon = typePart === "Energy" ? "\u26A1" : "\u23F1"; // ⚡ ⏱

  return (
    <g transform={`translate(${x},${y})`}>
      <text x={0} y={12} textAnchor="middle" fill="#d1d5db" fontSize={10} fontWeight={600}>
        {datePart}
      </text>
      <text x={0} y={26} textAnchor="middle" fill={typeColor} fontSize={9}>
        {typeIcon} {typePart}
      </text>
    </g>
  );
}

/* Inline percentage label rendered on each stacked segment */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function renderSegmentLabel(props: any) {
  const { x, y, width, height, value } = props;
  if (!value || value < 5 || height < 14) return null;
  return (
    <text
      x={x + width / 2}
      y={y + height / 2}
      fill="white"
      textAnchor="middle"
      dominantBaseline="middle"
      fontSize={10}
      fontWeight={600}
    >
      {value}%
    </text>
  );
}

export const MotionStateBarChart = memo(function MotionStateBarChart({ motionData }: Props) {
  const data = useMemo(() => {
    const byDate = new Map<string, {
      fwd_kwh: number; man_kwh: number; rev_kwh: number; stp_kwh: number; tot_kwh: number;
      fwd_hr: number; man_hr: number; rev_hr: number; stp_hr: number; tot_hr: number;
    }>();

    for (const m of motionData) {
      if (!byDate.has(m.date)) {
        byDate.set(m.date, {
          fwd_kwh: 0, man_kwh: 0, rev_kwh: 0, stp_kwh: 0, tot_kwh: 0,
          fwd_hr: 0, man_hr: 0, rev_hr: 0, stp_hr: 0, tot_hr: 0,
        });
      }
      const e = byDate.get(m.date)!;
      e.fwd_kwh += m.forward_kwh;
      e.man_kwh += m.maneuvering_kwh;
      e.rev_kwh += (m.reversing_kwh ?? 0);
      e.stp_kwh += m.stopped_kwh;
      e.tot_kwh += m.total_kwh;
      e.fwd_hr += m.forward_time_hours;
      e.man_hr += m.maneuvering_time_hours;
      e.rev_hr += (m.reversing_time_hours ?? 0);
      e.stp_hr += m.stopped_time_hours;
      e.tot_hr += m.total_time_hours;
    }

    const rows: RowData[] = [];
    const sortedDates = Array.from(byDate.keys()).sort();

    sortedDates.forEach((date) => {
      const v = byDate.get(date)!;
      const shortDate = formatShortDate(date);

      rows.push({
        label: `${shortDate} | Energy`,
        date,
        type: "Energy",
        Forward: pct(v.fwd_kwh, v.tot_kwh),
        Maneuvering: pct(v.man_kwh, v.tot_kwh),
        Reversing: pct(v.rev_kwh, v.tot_kwh),
        Stopped: pct(v.stp_kwh, v.tot_kwh),
        rawForward: v.fwd_kwh,
        rawManeuvering: v.man_kwh,
        rawReversing: v.rev_kwh,
        rawStopped: v.stp_kwh,
        rawTotal: v.tot_kwh,
        unit: "kWh",
      });

      rows.push({
        label: `${shortDate} | Time`,
        date,
        type: "Time",
        Forward: pct(v.fwd_hr, v.tot_hr),
        Maneuvering: pct(v.man_hr, v.tot_hr),
        Reversing: pct(v.rev_hr, v.tot_hr),
        Stopped: pct(v.stp_hr, v.tot_hr),
        rawForward: v.fwd_hr * 60,
        rawManeuvering: v.man_hr * 60,
        rawReversing: v.rev_hr * 60,
        rawStopped: v.stp_hr * 60,
        rawTotal: v.tot_hr * 60,
        unit: "min",
      });
    });

    return rows;
  }, [motionData]);

  if (data.length === 0) return null;

  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">
        Compare how much <strong className="text-orange-400">energy</strong> vs{" "}
        <strong className="text-sky-400">time</strong> each motion state uses.
        If maneuvering takes a small share of time but a large share of energy, it reveals inefficiency.
      </p>
      <ResponsiveContainer width="100%" height={320}>
        <BarChart data={data} barCategoryGap="12%">
          <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
          <XAxis
            dataKey="label"
            tick={CustomXTick as unknown as React.SVGProps<SVGTextElement>}
            height={40}
            axisLine={{ stroke: "#4b5563" }}
            tickLine={false}
          />
          <YAxis
            domain={[0, 100]}
            tick={{ fill: "#9ca3af", fontSize: 11 }}
            tickFormatter={(v: number) => `${v}%`}
            axisLine={{ stroke: "#4b5563" }}
            tickLine={{ stroke: "#4b5563" }}
          />
          <Tooltip
            content={({ payload }) => {
              if (!payload || payload.length === 0) return null;
              const row = payload[0].payload as RowData;
              return (
                <div className="bg-gray-800 border border-gray-700 rounded-lg p-2 text-xs text-gray-200">
                  <p className="font-medium mb-1">
                    {formatShortDate(row.date)} — {row.type} Distribution
                  </p>
                  <p>
                    <span className="inline-block w-2 h-2 rounded-full bg-blue-500 mr-1" />
                    Forward: {row.Forward}% ({row.rawForward.toFixed(1)} {row.unit})
                  </p>
                  <p>
                    <span className="inline-block w-2 h-2 rounded-full bg-orange-500 mr-1" />
                    Maneuvering: {row.Maneuvering}% ({row.rawManeuvering.toFixed(1)} {row.unit})
                  </p>
                  <p>
                    <span className="inline-block w-2 h-2 rounded-full mr-1" style={{ backgroundColor: "#a855f7" }} />
                    Reversing: {row.Reversing}% ({row.rawReversing.toFixed(1)} {row.unit})
                  </p>
                  <p>
                    <span className="inline-block w-2 h-2 rounded-full bg-red-500 mr-1" />
                    Stopped: {row.Stopped}% ({row.rawStopped.toFixed(1)} {row.unit})
                  </p>
                  <p className="mt-1 text-gray-400">
                    Total: {row.rawTotal.toFixed(1)} {row.unit}
                  </p>
                </div>
              );
            }}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="Forward" stackId="a" fill="#3b82f6" isAnimationActive={false} label={renderSegmentLabel} />
          <Bar dataKey="Maneuvering" stackId="a" fill="#f97316" isAnimationActive={false} label={renderSegmentLabel} />
          <Bar dataKey="Reversing" stackId="a" fill="#a855f7" isAnimationActive={false} label={renderSegmentLabel} />
          <Bar dataKey="Stopped" stackId="a" fill="#ef4444" isAnimationActive={false} label={renderSegmentLabel} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
});
