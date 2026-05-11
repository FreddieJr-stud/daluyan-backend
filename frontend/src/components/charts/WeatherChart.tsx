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
  ResponsiveContainer,
} from "recharts";
import type { WeatherSummary, TelemetryRow, Segment } from "@/lib/api";

interface SegmentData {
  segment: Segment;
  telemetry: TelemetryRow[];
}

interface Props {
  weather: WeatherSummary;
  segmentData: SegmentData[];
  onTimeClick?: (timestamp: number) => void;
}

/**
 * Weather chart with x-axis in cumulative trip minutes (matching SpeedPowerChart).
 * Hourly weather data is mapped onto the trip timeline by interpolating
 * between the hourly readings based on actual clock time at each cumulative minute.
 */
export const WeatherChart = memo(function WeatherChart({
  weather,
  segmentData,
  onTimeClick,
}: Props) {
  const { chartData, ticks } = useMemo(() => {
    if (segmentData.length === 0 || weather.hourly_weather.length === 0)
      return { chartData: [], ticks: [] };

    // Parse hourly weather into (ms-since-epoch, values) for interpolation
    const hourlyPoints = weather.hourly_weather
      .map((h) => ({
        ts: new Date(h.time).getTime(),
        temp: h.temperature_c,
        wind: h.wind_speed_kn,
        humidity: h.relative_humidity,
        precip: h.precipitation_mm,
      }))
      .filter((p) => !isNaN(p.ts));

    if (hourlyPoints.length === 0) return { chartData: [], ticks: [] };

    // Interpolate a value at a given timestamp from hourly data
    function interp(
      tsMs: number,
      key: "temp" | "wind" | "humidity" | "precip"
    ): number | null {
      // Find bracketing hourly entries
      let lo = 0;
      let hi = hourlyPoints.length - 1;

      if (tsMs <= hourlyPoints[lo].ts) return hourlyPoints[lo][key];
      if (tsMs >= hourlyPoints[hi].ts) return hourlyPoints[hi][key];

      for (let i = 0; i < hourlyPoints.length - 1; i++) {
        if (tsMs >= hourlyPoints[i].ts && tsMs <= hourlyPoints[i + 1].ts) {
          lo = i;
          hi = i + 1;
          break;
        }
      }

      const v0 = hourlyPoints[lo][key];
      const v1 = hourlyPoints[hi][key];
      if (v0 == null || v1 == null) return v0 ?? v1;

      const frac =
        (tsMs - hourlyPoints[lo].ts) /
        (hourlyPoints[hi].ts - hourlyPoints[lo].ts);
      return v0 + (v1 - v0) * frac;
    }

    // Walk segments in cumulative-minutes space (same logic as SpeedPowerChart)
    const rows: Record<string, number | null>[] = [];
    let cumulativeMin = 0;
    let nonEmptyIdx = 0;

    for (let segIdx = 0; segIdx < segmentData.length; segIdx++) {
      const { telemetry } = segmentData[segIdx];
      if (telemetry.length === 0) continue;

      const sorted = [...telemetry].sort(
        (a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      );

      const segT0 = new Date(sorted[0].timestamp).getTime();
      const segT1 = new Date(sorted[sorted.length - 1].timestamp).getTime();
      const segDurMin = (segT1 - segT0) / 60000;

      // Add gap between segments (same as SpeedPowerChart)
      if (nonEmptyIdx > 0) {
        rows.push({ min: cumulativeMin + 0.5, ts: 0, temp: null, wind: null });
        cumulativeMin += 1;
      }

      // Sample weather at start, every 2 cumulative minutes, and end
      const sampleInterval = 2;
      for (let m = 0; m <= segDurMin; m += sampleInterval) {
        const clockTs = segT0 + m * 60000;
        rows.push({
          min: Math.round((cumulativeMin + m) * 10) / 10,
          ts: clockTs,
          temp: interp(clockTs, "temp"),
          wind: interp(clockTs, "wind"),
        });
      }
      // Ensure we include the exact end
      const lastMin = Math.round((cumulativeMin + segDurMin) * 10) / 10;
      if (rows.length === 0 || (rows[rows.length - 1].min ?? 0) < lastMin) {
        rows.push({
          min: lastMin,
          ts: segT1,
          temp: interp(segT1, "temp"),
          wind: interp(segT1, "wind"),
        });
      }

      cumulativeMin += segDurMin;
      nonEmptyIdx++;
    }

    // Add dashed bridge data at segment gaps
    for (let i = 1; i < rows.length - 1; i++) {
      if (rows[i].temp === null && rows[i].wind === null && rows[i].ts === 0) {
        const prev = rows[i - 1];
        const next = rows[i + 1];
        if (prev.temp != null && next.temp != null) {
          prev.tempBridge = prev.temp;
          rows[i].tempBridge = (prev.temp + next.temp) / 2;
          next.tempBridge = next.temp;
        }
        if (prev.wind != null && next.wind != null) {
          prev.windBridge = prev.wind;
          rows[i].windBridge = (prev.wind + next.wind) / 2;
          next.windBridge = next.wind;
        }
      }
    }

    // Ticks every 10 minutes
    const maxMin =
      rows.length > 0 ? Math.max(...rows.map((r) => r.min as number)) : 0;
    const tickArr: number[] = [];
    for (let t = 0; t <= maxMin; t += 10) {
      tickArr.push(t);
    }

    return { chartData: rows, ticks: tickArr };
  }, [weather, segmentData]);

  if (chartData.length === 0) return null;

  return (
    <div className="h-[280px]">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={chartData}
          onClick={(state) => {
            if (onTimeClick && state?.activeTooltipIndex != null) {
              const pt = chartData[state.activeTooltipIndex as number];
              if (pt?.ts) onTimeClick(pt.ts);
            }
          }}
          style={{ cursor: onTimeClick ? "crosshair" : undefined }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#444" />
          <XAxis
            dataKey="min"
            type="number"
            domain={["dataMin", "dataMax"]}
            ticks={ticks}
            tick={{ fontSize: 10, fill: "#888" }}
            tickFormatter={(v: number) => `${Math.round(v)}`}
            label={{
              value: "Minutes",
              position: "insideBottomRight",
              offset: -5,
              fontSize: 10,
              fill: "#888",
            }}
          />
          <YAxis
            yAxisId="temp"
            orientation="left"
            tick={{ fontSize: 10, fill: "#888" }}
            domain={["auto", "auto"]}
            width={35}
            label={{
              value: "°C",
              angle: -90,
              position: "insideLeft",
              fontSize: 10,
              fill: "#f59e0b",
            }}
          />
          <YAxis
            yAxisId="wind"
            orientation="right"
            tick={{ fontSize: 10, fill: "#888" }}
            domain={[0, "auto"]}
            width={35}
            label={{
              value: "kn",
              angle: 90,
              position: "insideRight",
              fontSize: 10,
              fill: "#a855f7",
            }}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "#1c1c1c",
              border: "1px solid #333",
              borderRadius: "6px",
              fontSize: 12,
            }}
            labelFormatter={(v) => `${Math.round(Number(v))} min`}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            formatter={((value: any, name: any) => {
              if (value == null) return ["-", name ?? ""];
              if (name === "Temp (°C)")
                return [`${Number(value).toFixed(1)}°C`, "Temp"];
              if (name === "Wind (kn)")
                return [`${Number(value).toFixed(1)} kn`, "Wind"];
              return [value, name ?? ""];
            }) as never}
          />
          <Legend wrapperStyle={{ color: "#d4d4d8" }} />
          {/* Dashed bridge lines across segment gaps */}
          <Line
            yAxisId="temp"
            type="monotone"
            dataKey="tempBridge"
            stroke="#f59e0b"
            strokeWidth={2}
            strokeDasharray="6 4"
            opacity={0.4}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
            legendType="none"
          />
          <Line
            yAxisId="wind"
            type="monotone"
            dataKey="windBridge"
            stroke="#a855f7"
            strokeWidth={2}
            strokeDasharray="6 4"
            opacity={0.4}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
            legendType="none"
          />

          {/* Solid segment lines */}
          <Line
            yAxisId="temp"
            type="monotone"
            dataKey="temp"
            stroke="#f59e0b"
            strokeWidth={2}
            dot={false}
            name="Temp (°C)"
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            yAxisId="wind"
            type="monotone"
            dataKey="wind"
            stroke="#a855f7"
            strokeWidth={2}
            dot={false}
            name="Wind (kn)"
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
});
