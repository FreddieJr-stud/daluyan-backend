"use client";

import { memo, useMemo } from "react";
import type { DailySummary, WeatherSummary } from "@/lib/api";

interface Props {
  summaries: DailySummary[];
  weatherSummaries: WeatherSummary[];
}

function formatShortDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

type CellInfo = { value: number | null; isBest: boolean; isWorst: boolean };

function rankColumn(
  values: (number | null)[],
  lowerIsBetter: boolean
): CellInfo[] {
  const valid = values.filter((v): v is number => v !== null && v > 0);
  if (valid.length < 2) return values.map((v) => ({ value: v, isBest: false, isWorst: false }));

  const best = lowerIsBetter ? Math.min(...valid) : Math.max(...valid);
  const worst = lowerIsBetter ? Math.max(...valid) : Math.min(...valid);

  return values.map((v) => ({
    value: v,
    isBest: v === best,
    isWorst: v === worst,
  }));
}

export const DailyKPITable = memo(function DailyKPITable({ summaries, weatherSummaries }: Props) {
  const rows = useMemo(() => {
    const weatherMap = new Map<string, WeatherSummary>();
    for (const ws of weatherSummaries) {
      weatherMap.set(ws.date, ws);
    }

    return summaries.map((s) => {
      const w = weatherMap.get(s.date);
      return {
        date: s.date,
        trips: s.total_trips,
        distance: s.total_distance_km,
        energy: s.total_motor_energy_kwh,
        avgEcon: s.avg_energy_economy,
        dsEcon: s.avg_downstream_economy,
        usEcon: s.avg_upstream_economy,
        wind: w?.wind_avg_kn ?? null,
        temp: w?.temp_avg_c ?? null,
        precip: w?.total_precipitation_mm ?? null,
      };
    });
  }, [summaries, weatherSummaries]);

  // Rank each column
  const ranked = useMemo(() => {
    const trips = rankColumn(rows.map((r) => r.trips), false);
    const distance = rankColumn(rows.map((r) => r.distance), false);
    const energy = rankColumn(rows.map((r) => r.energy), false);
    const avgEcon = rankColumn(rows.map((r) => r.avgEcon), true);
    const dsEcon = rankColumn(rows.map((r) => r.dsEcon), true);
    const usEcon = rankColumn(rows.map((r) => r.usEcon), true);

    return rows.map((r, i) => ({
      ...r,
      _trips: trips[i],
      _distance: distance[i],
      _energy: energy[i],
      _avgEcon: avgEcon[i],
      _dsEcon: dsEcon[i],
      _usEcon: usEcon[i],
    }));
  }, [rows]);

  if (ranked.length === 0) return null;

  function cellClass(info: CellInfo): string {
    if (info.isBest) return "bg-green-900/30";
    if (info.isWorst) return "bg-red-900/30";
    return "";
  }

  function fmt(v: number | null, decimals = 2): string {
    if (v === null || v === undefined) return "-";
    return v.toFixed(decimals);
  }

  return (
    <div className="overflow-x-auto overflow-y-auto max-h-[400px]">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-card z-10">
          <tr className="text-muted-foreground border-b border-border">
            <th className="text-left py-2 px-2 font-medium">Date</th>
            <th className="text-right py-2 px-2 font-medium">Trips</th>
            <th className="text-right py-2 px-2 font-medium">Dist (km)</th>
            <th className="text-right py-2 px-2 font-medium">Energy (kWh)</th>
            <th className="text-right py-2 px-2 font-medium">Avg Econ</th>
            <th className="text-right py-2 px-2 font-medium">DS Econ</th>
            <th className="text-right py-2 px-2 font-medium">US Econ</th>
            <th className="text-right py-2 px-2 font-medium">Wind (kn)</th>
            <th className="text-right py-2 px-2 font-medium">Temp (C)</th>
            <th className="text-right py-2 px-2 font-medium">Precip (mm)</th>
          </tr>
        </thead>
        <tbody>
          {ranked.map((r) => (
            <tr key={r.date} className="border-b border-border/50 hover:bg-accent/30">
              <td className="py-2 px-2 font-medium">{formatShortDate(r.date)}</td>
              <td className={`text-right py-2 px-2 font-mono ${cellClass(r._trips)}`}>{r.trips}</td>
              <td className={`text-right py-2 px-2 font-mono ${cellClass(r._distance)}`}>{fmt(r.distance)}</td>
              <td className={`text-right py-2 px-2 font-mono ${cellClass(r._energy)}`}>{fmt(r.energy)}</td>
              <td className={`text-right py-2 px-2 font-mono ${cellClass(r._avgEcon)}`}>{fmt(r.avgEcon)}</td>
              <td className={`text-right py-2 px-2 font-mono ${cellClass(r._dsEcon)}`}>{fmt(r.dsEcon)}</td>
              <td className={`text-right py-2 px-2 font-mono ${cellClass(r._usEcon)}`}>{fmt(r.usEcon)}</td>
              <td className="text-right py-2 px-2 font-mono">{fmt(r.wind, 1)}</td>
              <td className="text-right py-2 px-2 font-mono">{fmt(r.temp, 1)}</td>
              <td className="text-right py-2 px-2 font-mono">{fmt(r.precip, 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});
