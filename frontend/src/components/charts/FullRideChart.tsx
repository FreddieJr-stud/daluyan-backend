"use client";

import { memo, useMemo } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceArea,
  ResponsiveContainer,
} from "recharts";
import type { TelemetryRow, Segment } from "@/lib/api";

interface SegmentData {
  segment: Segment;
  telemetry: TelemetryRow[];
}

interface Props {
  segmentData: SegmentData[];
  metric: "power" | "speed" | "soc" | "heading";
  /** Called with the epoch-ms timestamp of the clicked point */
  onTimeClick?: (timestamp: number) => void;
}

/**
 * Full Ride chart: plots all segments on one timeline.
 * Uses separate line series for upstream vs downstream so they
 * appear in different colors.
 */
export const FullRideChart = memo(function FullRideChart({
  segmentData,
  metric,
  onTimeClick,
}: Props) {
  const chartData = useMemo(() => {
    const rows: Record<string, unknown>[] = [];

    let lastTs = 0;
    segmentData.forEach(({ segment, telemetry }, segIdx) => {
      const dir = segment.direction;

      // Insert null gap between segments to break the line
      if (segIdx > 0 && lastTs > 0) {
        rows.push({ time: "", ts: lastTs + 1, ds: null, us: null });
      }

      for (const row of telemetry) {
        const time = new Date(row.timestamp).toLocaleTimeString("en-PH", {
          hour: "2-digit",
          minute: "2-digit",
        });
        const ts = new Date(row.timestamp).getTime();

        let dsVal: number | null = null;
        let usVal: number | null = null;

        const value =
          metric === "power"
            ? row.motor_power_combined
            : metric === "speed"
              ? row.speed_over_ground
              : metric === "heading"
                ? row.heading
                : row.soc_percent;

        if (dir === "downstream") dsVal = value;
        else usVal = value;

        rows.push({ time, ts, ds: dsVal, us: usVal });
        lastTs = ts;
      }
    });

    // Sort by actual timestamp
    rows.sort((a, b) => (a.ts as number) - (b.ts as number));

    // Add dashed bridge data at segment gaps
    for (let i = 1; i < rows.length - 1; i++) {
      if (rows[i].ds === null && rows[i].us === null && rows[i].time === "") {
        const prev = rows[i - 1];
        const next = rows[i + 1];
        const prevVal = (prev.ds ?? prev.us) as number | null;
        const nextVal = (next.ds ?? next.us) as number | null;
        if (prevVal != null && nextVal != null) {
          prev.bridge = prevVal;
          rows[i].bridge = (prevVal + nextVal) / 2;
          next.bridge = nextVal;
        }
      }
    }

    // Downsample, preserving bridge rows
    const step = Math.max(1, Math.floor(rows.length / 500));
    return rows.filter((_, i) => i % step === 0 || rows[i].bridge != null);
  }, [segmentData, metric]);

  const label =
    metric === "power"
      ? "kW"
      : metric === "speed"
        ? "knots"
        : metric === "heading"
          ? "deg"
          : "SOC %";
  const title =
    metric === "power"
      ? "Motor Power"
      : metric === "speed"
        ? "Speed"
        : metric === "heading"
          ? "Heading"
          : "Battery SOC";

  const isHeading = metric === "heading";

  return (
    <ResponsiveContainer width="100%" height={isHeading ? 220 : 280}>
      <LineChart
        data={chartData}
        onClick={(state) => {
          if (onTimeClick && state?.activeTooltipIndex != null) {
            const pt = chartData[state.activeTooltipIndex as number];
            if (pt?.ts) onTimeClick(pt.ts as number);
          }
        }}
        style={{ cursor: onTimeClick ? "crosshair" : undefined }}
      >
        <CartesianGrid strokeDasharray="3 3" stroke="#444" />
        <XAxis
          dataKey="time"
          tick={{ fontSize: 10, fill: "#d4d4d8" }}
          interval="preserveStartEnd"
        />
        <YAxis
          label={{ value: label, angle: -90, position: "insideLeft", fill: "#d4d4d8" }}
          tick={{ fontSize: 11, fill: "#d4d4d8" }}
          domain={
            isHeading ? [0, 360] : metric === "soc" ? [0, 100] : undefined
          }
          ticks={isHeading ? [0, 90, 180, 270, 360] : undefined}
        />
        <Tooltip
          contentStyle={{ backgroundColor: "#27272a", border: "1px solid #52525b", color: "#fafafa" }}
          labelStyle={{ color: "#fafafa" }}
          itemStyle={{ color: "#fafafa" }}
          formatter={
            isHeading
              ? (value: unknown) => [`${Number(value).toFixed(0)}\u00B0`, "Heading"]
              : undefined
          }
        />
        <Legend wrapperStyle={{ color: "#d4d4d8" }} />
        {/* Heading direction bands */}
        {isHeading && (
          <ReferenceArea
            y1={240}
            y2={320}
            fill="#22c55e"
            fillOpacity={0.08}
            label={{ value: "DS band", fill: "#22c55e", fontSize: 9, position: "insideTopRight" }}
          />
        )}
        {isHeading && (
          <ReferenceArea
            y1={60}
            y2={160}
            fill="#eab308"
            fillOpacity={0.08}
            label={{ value: "US band", fill: "#eab308", fontSize: 9, position: "insideTopRight" }}
          />
        )}
        {/* Dashed bridge line across segment gaps (gray, neutral) */}
        <Line
          type="monotone"
          dataKey="bridge"
          stroke="#9ca3af"
          dot={false}
          strokeWidth={1.5}
          strokeDasharray="6 4"
          opacity={0.5}
          connectNulls={false}
          isAnimationActive={false}
          legendType="none"
        />

        {/* Solid direction lines */}
        <Line
          type="monotone"
          dataKey="ds"
          stroke="#22c55e"
          name={`Downstream ${title}`}
          dot={false}
          strokeWidth={2}
          connectNulls={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="us"
          stroke="#eab308"
          name={`Upstream ${title}`}
          dot={false}
          strokeWidth={2}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
});
