"use client";

import React, { useMemo } from "react";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ChartCard, type ChartExportData } from "@/components/ChartCard";
import type { WeatherSummary } from "@/lib/api";

const WMO_DESCRIPTIONS: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  80: "Slight showers",
  81: "Moderate showers",
  82: "Violent showers",
  95: "Thunderstorm",
  96: "Thunderstorm + hail",
  99: "Severe thunderstorm",
};

function decodeWMO(code: number | null): string {
  if (code == null) return "N/A";
  return WMO_DESCRIPTIONS[code] ?? `Code ${code}`;
}

function dominantWeatherCode(weather: WeatherSummary): number | null {
  const codes = weather.hourly_weather
    .map((h) => h.weather_code)
    .filter((c): c is number => c != null);
  if (codes.length === 0) return null;
  const maxCode = Math.max(...codes);
  return maxCode;
}

function fmtVal(v: number | null | undefined, decimals = 1): string {
  if (v == null || isNaN(v)) return "-";
  return v.toFixed(decimals);
}

interface WeatherCardProps {
  weather: WeatherSummary | null;
  loading: boolean;
}

const WeatherCardInner = React.memo(function WeatherCardInner({
  weather,
  loading,
}: WeatherCardProps) {
  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Weather Conditions</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!weather) return null;

  const code = dominantWeatherCode(weather);
  const description = decodeWMO(code);

  // Prepare hourly sparkline data
  const hourlyData = useMemo(() => {
    return weather.hourly_weather.map((h) => ({
      hour: new Date(h.time).getHours(),
      temp: h.temperature_c,
      wind: h.wind_speed_kn,
    }));
  }, [weather]);

  // Export data for weather
  const weatherExport = useMemo<ChartExportData>(() => {
    return {
      columns: [
        { header: "Hour", key: "time", width: 18 },
        { header: "Temperature (C)", key: "temperature_c" },
        { header: "Wind Speed (kn)", key: "wind_speed_kn" },
        { header: "Humidity (%)", key: "relative_humidity" },
        { header: "Precipitation (mm)", key: "precipitation_mm" },
        { header: "Cloud Cover (%)", key: "cloud_cover_percent" },
        { header: "Weather Code", key: "weather_code" },
      ],
      rows: weather.hourly_weather.map((h) => ({
        time: h.time,
        temperature_c: h.temperature_c,
        wind_speed_kn: h.wind_speed_kn,
        relative_humidity: h.relative_humidity,
        precipitation_mm: h.precipitation_mm,
        cloud_cover_percent: h.cloud_cover_percent,
        weather_code: h.weather_code,
      })),
      sheetName: "Weather",
    };
  }, [weather]);

  return (
    <ChartCard title="Weather Conditions" filename={`weather-${weather.date}`} exportData={weatherExport}>
        <p className="text-[10px] text-muted-foreground mb-3">
          Manila Bay marine data (proxy for Pasig River)
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-sm">
          <div>
            <p className="text-muted-foreground text-xs">Temperature</p>
            <p className="font-mono font-medium">
              {fmtVal(weather.temp_min_c, 0)}-{fmtVal(weather.temp_max_c, 0)}°C
            </p>
          </div>
          <div>
            <p className="text-muted-foreground text-xs">Wind</p>
            <p className="font-mono font-medium">
              {fmtVal(weather.wind_avg_kn)} kn {weather.wind_dominant_direction ?? ""}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground text-xs">Precipitation</p>
            <p className="font-mono font-medium">
              {fmtVal(weather.total_precipitation_mm)} mm
            </p>
          </div>
          <div>
            <p className="text-muted-foreground text-xs">Conditions</p>
            <p className="font-medium">{description}</p>
          </div>
          <div>
            <p className="text-muted-foreground text-xs">Humidity</p>
            <p className="font-mono font-medium">
              {fmtVal(weather.avg_humidity, 0)}%
            </p>
          </div>
          <div>
            <p className="text-muted-foreground text-xs">Waves</p>
            <p className="font-mono font-medium">
              {fmtVal(weather.avg_wave_height_m)} m
            </p>
          </div>
        </div>

        {/* Hourly sparkline chart */}
        {hourlyData.length > 0 && (
          <div className="mt-4 h-[160px]">
            <p className="text-xs text-muted-foreground mb-1">
              Hourly Temperature &amp; Wind
            </p>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={hourlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#333" />
                <XAxis
                  dataKey="hour"
                  tick={{ fontSize: 10, fill: "#888" }}
                  tickFormatter={(v: number) =>
                    `${v.toString().padStart(2, "0")}:00`
                  }
                  interval={2}
                />
                <YAxis
                  yAxisId="temp"
                  orientation="left"
                  tick={{ fontSize: 10, fill: "#888" }}
                  domain={["auto", "auto"]}
                  width={30}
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
                  width={30}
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
                  labelFormatter={(v) =>
                    `${String(v).padStart(2, "0")}:00`
                  }
                  formatter={((value: unknown, name: unknown) => {
                    if (value == null) return ["-", name ?? ""];
                    if (name === "Temp (°C)")
                      return [`${Number(value).toFixed(1)}°C`, "Temp"];
                    if (name === "Wind (kn)")
                      return [`${Number(value).toFixed(1)} kn`, "Wind"];
                    return [value, name ?? ""];
                  }) as never}
                />
                <Legend wrapperStyle={{ color: "#d4d4d8", fontSize: 12 }} />
                <Line
                  yAxisId="temp"
                  type="monotone"
                  dataKey="temp"
                  stroke="#f59e0b"
                  strokeWidth={2}
                  dot={false}
                  name="Temp (°C)"
                  connectNulls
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
                  connectNulls
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
    </ChartCard>
  );
});

export { WeatherCardInner as WeatherCard };
