"use client";

import { memo, useMemo } from "react";
import {
  ComposedChart, Scatter, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend, ZAxis,
} from "recharts";
import type { SegmentComparisonRow } from "@/lib/api";

interface Props {
  segments: SegmentComparisonRow[];
}

function formatShortDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Simple linear regression: returns [slope, intercept] */
function linearRegression(points: { x: number; y: number }[]): [number, number] {
  const n = points.length;
  if (n < 2) return [0, 0];
  const sumX = points.reduce((s, p) => s + p.x, 0);
  const sumY = points.reduce((s, p) => s + p.y, 0);
  const sumXY = points.reduce((s, p) => s + p.x * p.y, 0);
  const sumX2 = points.reduce((s, p) => s + p.x * p.x, 0);
  const denom = n * sumX2 - sumX * sumX;
  if (denom === 0) return [0, sumY / n];
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return [slope, intercept];
}

/**
 * Calendar Trend: SOC consumed per trip over calendar dates.
 * Shows individual trips as scatter dots, daily averages as larger dots,
 * and a linear trend line for DS and US to reveal battery degradation.
 */
export const SOCConsumptionOverlay = memo(function SOCConsumptionOverlay({
  segments,
}: Props) {
  const { chartData, dsAvgs, usAvgs, dsTrend, usTrend, dates } = useMemo(() => {
    // Group by date + direction
    const byDateDir = new Map<string, number[]>();
    const dateSet = new Set<string>();

    for (const seg of segments) {
      if (seg.soc_consumed <= 0) continue;
      dateSet.add(seg.date);
      const key = `${seg.date}_${seg.direction}`;
      if (!byDateDir.has(key)) byDateDir.set(key, []);
      byDateDir.get(key)!.push(seg.soc_consumed);
    }

    const dates = Array.from(dateSet).sort();

    // Build chart rows — one per date with averages
    const dsAvgs: { date: string; idx: number; avg: number }[] = [];
    const usAvgs: { date: string; idx: number; avg: number }[] = [];
    const chartData: Record<string, string | number | null>[] = [];

    dates.forEach((date, idx) => {
      const dsVals = byDateDir.get(`${date}_downstream`) || [];
      const usVals = byDateDir.get(`${date}_upstream`) || [];

      const dsAvg = dsVals.length > 0 ? dsVals.reduce((a, b) => a + b, 0) / dsVals.length : null;
      const usAvg = usVals.length > 0 ? usVals.reduce((a, b) => a + b, 0) / usVals.length : null;

      if (dsAvg !== null) dsAvgs.push({ date, idx, avg: dsAvg });
      if (usAvg !== null) usAvgs.push({ date, idx, avg: usAvg });

      chartData.push({
        date: formatShortDate(date),
        idx,
        ds_avg: dsAvg !== null ? Number(dsAvg.toFixed(2)) : null,
        us_avg: usAvg !== null ? Number(usAvg.toFixed(2)) : null,
      });
    });

    // Linear regression trend lines
    const dsReg = linearRegression(dsAvgs.map((d) => ({ x: d.idx, y: d.avg })));
    const usReg = linearRegression(usAvgs.map((d) => ({ x: d.idx, y: d.avg })));

    // Compute trend values at each date position
    const dsTrend = chartData.map((d) => {
      const x = d.idx as number;
      return dsAvgs.length >= 2 ? Number((dsReg[0] * x + dsReg[1]).toFixed(2)) : null;
    });
    const usTrend = chartData.map((d) => {
      const x = d.idx as number;
      return usAvgs.length >= 2 ? Number((usReg[0] * x + usReg[1]).toFixed(2)) : null;
    });

    // Merge trend into chart data
    chartData.forEach((row, i) => {
      row.ds_trend = dsTrend[i];
      row.us_trend = usTrend[i];
    });

    return { chartData, dsAvgs, usAvgs, dsTrend, usTrend, dates };
  }, [segments]);

  if (chartData.length === 0) return null;

  return (
    <ResponsiveContainer width="100%" height={320}>
      <ComposedChart data={chartData}>
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
        <XAxis
          dataKey="date"
          tick={{ fill: "#9ca3af", fontSize: 10 }}
          interval={Math.max(0, Math.floor(chartData.length / 15))}
        />
        <YAxis
          tick={{ fill: "#9ca3af", fontSize: 11 }}
          label={{ value: "SOC Consumed (%)", angle: -90, position: "insideLeft", fill: "#9ca3af", fontSize: 12 }}
        />
        <ZAxis range={[50, 50]} />
        <Tooltip
          content={({ label, payload }) => {
            if (!payload || payload.length === 0) return null;
            // Only show the 4 metric series, skip raw data fields like "date", "idx"
            const METRIC_KEYS = new Set(["ds_avg", "us_avg", "ds_trend", "us_trend"]);
            const items = payload.filter(
              (p) =>
                p.value !== null &&
                p.value !== undefined &&
                METRIC_KEYS.has(String(p.dataKey))
            );
            if (items.length === 0) return null;

            const LABELS: Record<string, string> = {
              ds_avg: "Downstream Avg",
              us_avg: "Upstream Avg",
              ds_trend: "DS Trend",
              us_trend: "US Trend",
            };

            return (
              <div className="bg-gray-800 border border-gray-700 rounded-lg p-2 text-xs text-gray-200">
                <p className="font-medium mb-1">{label}</p>
                {items.map((item) => {
                  const key = String(item.dataKey);
                  return (
                    <p key={key} style={{ color: String(item.color) }}>
                      {LABELS[key] || key}: {Number(item.value).toFixed(1)}%
                    </p>
                  );
                })}
              </div>
            );
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />

        {/* Daily average scatter dots */}
        <Scatter
          name="Downstream Avg"
          dataKey="ds_avg"
          fill="#22c55e"
          isAnimationActive={false}
        />
        <Scatter
          name="Upstream Avg"
          dataKey="us_avg"
          fill="#eab308"
          isAnimationActive={false}
        />

        {/* Trend lines */}
        {dsAvgs.length >= 2 && (
          <Line
            type="linear"
            dataKey="ds_trend"
            name="DS Trend"
            stroke="#22c55e"
            strokeWidth={2}
            strokeDasharray="8 4"
            dot={false}
            connectNulls
            isAnimationActive={false}
          />
        )}
        {usAvgs.length >= 2 && (
          <Line
            type="linear"
            dataKey="us_trend"
            name="US Trend"
            stroke="#eab308"
            strokeWidth={2}
            strokeDasharray="8 4"
            dot={false}
            connectNulls
            isAnimationActive={false}
          />
        )}
      </ComposedChart>
    </ResponsiveContainer>
  );
});
