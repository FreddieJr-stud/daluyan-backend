"use client";

import { memo, useMemo } from "react";
import {
  ComposedChart, Scatter, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend, ZAxis,
} from "recharts";
import type { SegmentRidershipRow } from "@/lib/api";

interface Props {
  segments: SegmentRidershipRow[];
}

interface ScatterPoint {
  x: number;
  y: number;
  date: string;
  segment_id: string;
  direction: string;
}

function linearRegression(points: { x: number; y: number }[]): { slope: number; intercept: number } | null {
  if (points.length < 2) return null;
  const n = points.length;
  let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
  for (const p of points) {
    sumX += p.x;
    sumY += p.y;
    sumXY += p.x * p.y;
    sumX2 += p.x * p.x;
  }
  const denom = n * sumX2 - sumX * sumX;
  if (Math.abs(denom) < 1e-10) return null;
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return { slope, intercept };
}

function buildTrendLine(
  points: ScatterPoint[],
  reg: { slope: number; intercept: number },
): { x: number; y: number }[] {
  if (points.length === 0) return [];
  const xs = points.map((p) => p.x);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  return [
    { x: minX, y: reg.slope * minX + reg.intercept },
    { x: maxX, y: reg.slope * maxX + reg.intercept },
  ];
}

export const PassengerEconomyScatter = memo(function PassengerEconomyScatter({
  segments,
}: Props) {
  const { downstream, upstream, dsTrend, usTrend } = useMemo(() => {
    const downstream: ScatterPoint[] = [];
    const upstream: ScatterPoint[] = [];

    for (const seg of segments) {
      if (
        seg.passengers_on_board === null ||
        seg.energy_economy_kwh_per_km === null ||
        seg.passengers_on_board <= 0
      ) continue;

      const point: ScatterPoint = {
        x: seg.passengers_on_board,
        y: seg.energy_economy_kwh_per_km,
        date: seg.date,
        segment_id: seg.segment_id,
        direction: seg.direction,
      };

      if (seg.direction === "downstream") downstream.push(point);
      else upstream.push(point);
    }

    const dsReg = linearRegression(downstream);
    const usReg = linearRegression(upstream);
    const dsTrend = dsReg ? buildTrendLine(downstream, dsReg) : [];
    const usTrend = usReg ? buildTrendLine(upstream, usReg) : [];

    return { downstream, upstream, dsTrend, usTrend };
  }, [segments]);

  if (downstream.length === 0 && upstream.length === 0) {
    return (
      <div className="flex items-center justify-center h-[340px] text-muted-foreground text-sm">
        No segment data with both ridership and energy metrics
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={340}>
      <ComposedChart margin={{ top: 5, right: 15, bottom: 25, left: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
        <XAxis
          type="number"
          dataKey="x"
          name="Passengers"
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{ value: "Passengers on Board", position: "insideBottom", offset: -10, fill: "#9ca3af", fontSize: 11 }}
        />
        <YAxis
          type="number"
          dataKey="y"
          name="Economy (kWh/km)"
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{ value: "kWh/km", angle: -90, position: "insideLeft", fill: "#9ca3af", fontSize: 11 }}
        />
        <ZAxis range={[40, 40]} />
        <Tooltip
          content={({ payload }) => {
            if (!payload || payload.length === 0) return null;
            const d = payload[0].payload as ScatterPoint;
            if (!d.segment_id) return null;
            return (
              <div className="bg-gray-800 border border-gray-700 rounded-lg p-2 text-xs text-gray-200">
                <p className="font-medium">{d.segment_id}</p>
                <p>Date: {d.date}</p>
                <p>Direction: {d.direction}</p>
                <p>Passengers: {d.x}</p>
                <p>Economy: {d.y.toFixed(2)} kWh/km</p>
              </div>
            );
          }}
        />
        <Legend verticalAlign="top" align="center" wrapperStyle={{ fontSize: 12, paddingBottom: 8, width: "100%", textAlign: "center" }} />
        {downstream.length > 0 && (
          <Scatter
            name="Downstream"
            data={downstream}
            fill="#22c55e"
            isAnimationActive={false}
          />
        )}
        {upstream.length > 0 && (
          <Scatter
            name="Upstream"
            data={upstream}
            fill="#eab308"
            isAnimationActive={false}
          />
        )}
        {dsTrend.length > 0 && (
          <Line
            data={dsTrend}
            dataKey="y"
            stroke="#22c55e"
            strokeWidth={3}
            strokeDasharray="8 4"
            strokeOpacity={0.8}
            dot={false}
            isAnimationActive={false}
            legendType="none"
            tooltipType="none"
          />
        )}
        {usTrend.length > 0 && (
          <Line
            data={usTrend}
            dataKey="y"
            stroke="#eab308"
            strokeWidth={3}
            strokeDasharray="8 4"
            strokeOpacity={0.8}
            dot={false}
            isAnimationActive={false}
            legendType="none"
            tooltipType="none"
          />
        )}
      </ComposedChart>
    </ResponsiveContainer>
  );
});
