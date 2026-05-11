"use client";

import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartCard, type ChartExportData } from "@/components/ChartCard";
import { computeBreakdown } from "@/components/charts/EnergyBreakdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CalendarGrid } from "@/components/CalendarGrid";
import { StepIndicator } from "@/components/StepIndicator";
import { Skeleton } from "@/components/ui/skeleton";
import { useDates, useIdleDates, useSegments, useWeather, useChargingSessions } from "@/lib/hooks";
import { getExportUrl, getSegmentTelemetryExportUrl, getFullDayTelemetryExportUrl, getSegmentTelemetry, fetchBatched, getOffDates, type Segment, type TelemetryRow } from "@/lib/api";
import { TelemetryExportDialog } from "@/components/TelemetryExportDialog";
import { OffDataExportDialog } from "@/components/OffDataExportDialog";
import { exportToExcel } from "@/lib/excel";
import { WeatherCard } from "@/components/WeatherCard";
import { EconomyChart } from "@/components/charts/EconomyChart";
import { SingleTripEnergyBreakdown, FullRideEnergyBreakdown } from "@/components/charts/EnergyBreakdown";
import { SegmentDetail } from "@/components/SegmentDetail";
import { EmptyState } from "@/components/EmptyState";
import { useDateFilter } from "@/lib/DateContext";

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s`;
}

function avg(arr: number[]): number {
  return arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function sum(arr: number[]): number {
  return arr.reduce((a, b) => a + b, 0);
}

function fmtNum(v: number | null | undefined, decimals = 2): string {
  if (v == null || isNaN(v)) return "-";
  return v.toFixed(decimals);
}

function computeDirectionSummary(segs: Segment[]) {
  const valid = segs.filter((s) => (s.distance_km ?? 0) > 0);
  const totalDist = sum(valid.map((s) => s.distance_km ?? 0));
  const totalMotorEnergy = sum(valid.map((s) => s.motor_energy_kwh ?? 0));
  const totalSocEnergy = sum(valid.map((s) => s.soc_energy_kwh ?? 0));
  const totalHvEnergy = sum(valid.map((s) => s.hv_battery_energy_kwh ?? 0));
  const motorEconomy = totalDist > 0 ? totalMotorEnergy / totalDist : null;
  const socEconomy = totalDist > 0 ? totalSocEnergy / totalDist : null;
  const hvEconomy = totalDist > 0 ? totalHvEnergy / totalDist : null;
  const avgSpd = avg(valid.map((s) => s.avg_speed ?? 0));
  const minSpd = valid.length > 0 ? Math.min(...valid.map((s) => s.min_speed ?? Infinity)) : 0;
  const maxSpd = valid.length > 0 ? Math.max(...valid.map((s) => s.max_speed ?? 0)) : 0;
  const avgPwr = avg(valid.map((s) => s.avg_power ?? 0));
  const minPwr = valid.length > 0 ? Math.min(...valid.map((s) => s.min_power ?? Infinity)) : 0;
  const maxPwr = valid.length > 0 ? Math.max(...valid.map((s) => s.max_power ?? 0)) : 0;
  const totalDuration = sum(valid.map((s) => s.duration_seconds ?? 0));

  return {
    trips: valid.length,
    totalDist,
    totalMotorEnergy,
    totalSocEnergy,
    totalHvEnergy,
    motorEconomy,
    socEconomy,
    hvEconomy,
    avgSpd,
    minSpd,
    maxSpd,
    avgPwr,
    minPwr,
    maxPwr,
    totalDuration,
  };
}

function SegmentCard({ seg, onClick, weatherBadge }: { seg: Segment; onClick: () => void; weatherBadge?: string }) {
  return (
    <button
      onClick={onClick}
      className="w-full text-left p-3 rounded-lg border border-border bg-card hover:bg-muted/50 transition-colors"
    >
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <span
            className="text-lg"
            aria-label={seg.direction}
          >
            {seg.direction === "downstream" ? "\u2192" : "\u2190"}
          </span>
          <div>
            <p className="text-sm font-medium">
              {seg.departure_station} &rarr; {seg.arrival_station}
            </p>
            <div className="flex items-center gap-1.5 mt-0.5">
              <Badge
                variant={seg.direction === "downstream" ? "default" : "secondary"}
                className="text-[10px]"
              >
                {seg.direction}
              </Badge>
              {weatherBadge && (
                <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                  {weatherBadge}
                </span>
              )}
            </div>
          </div>
        </div>
        <a
          href={getSegmentTelemetryExportUrl(seg.segment_id)}
          download
          onClick={(e) => e.stopPropagation()}
          className="p-1.5 rounded bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-colors"
          title="Download xlsx"
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 2v8M5 7l3 3 3-3M3 12h10" />
          </svg>
        </a>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <span><span className="text-muted-foreground">Dist:</span> <span className="font-mono">{seg.distance_km?.toFixed(2) ?? "-"} km</span></span>
        <span><span className="text-muted-foreground">Economy:</span> <span className="font-mono">{seg.energy_economy_kwh_per_km?.toFixed(2) ?? "-"} kWh/km</span></span>
        <span><span className="text-muted-foreground">Energy:</span> <span className="font-mono">{seg.motor_energy_kwh?.toFixed(2) ?? "-"} kWh</span></span>
        <span><span className="text-muted-foreground">SOC:</span> <span className="font-mono">{seg.first_soc?.toFixed(0) ?? "-"}% &rarr; {seg.last_soc?.toFixed(0) ?? "-"}%</span></span>
        <span><span className="text-muted-foreground">Speed:</span> <span className="font-mono">{seg.avg_speed?.toFixed(1) ?? "-"} kn</span></span>
        <span><span className="text-muted-foreground">Duration:</span> <span className="font-mono">{seg.duration_seconds ? formatDuration(seg.duration_seconds) : "-"}</span></span>
      </div>
    </button>
  );
}

function SegmentRow({ seg, onClick }: { seg: Segment; onClick: () => void }) {
  return (
    <tr className="border-b border-border hover:bg-muted/50 transition-colors cursor-pointer" onClick={onClick}>
      <td className="px-3 py-2 text-sm font-mono">{seg.segment_id}</td>
      <td className="px-3 py-2 text-sm">{seg.departure_station}</td>
      <td className="px-3 py-2 text-sm">{seg.arrival_station}</td>
      <td className="px-3 py-2">
        <Badge variant={seg.direction === "downstream" ? "default" : "secondary"}>
          {seg.direction}
        </Badge>
      </td>
      <td className="px-3 py-2 text-sm font-mono">
        {seg.distance_km?.toFixed(2) ?? "-"}
      </td>
      <td className="px-3 py-2 text-sm font-mono">
        {seg.avg_speed?.toFixed(1) ?? "-"}
      </td>
      <td className="px-3 py-2 text-sm font-mono">
        {seg.motor_energy_kwh?.toFixed(2) ?? "-"}
      </td>
      <td className="px-3 py-2 text-sm font-mono">
        {seg.energy_economy_kwh_per_km?.toFixed(2) ?? "-"}
      </td>
      <td className="px-3 py-2 text-sm font-mono">
        {seg.soc_energy_kwh?.toFixed(2) ?? "-"}
      </td>
      <td className="px-3 py-2 text-sm font-mono">
        {seg.duration_seconds ? formatDuration(seg.duration_seconds) : "-"}
      </td>
      <td className="px-3 py-2 text-sm font-mono">
        {seg.first_soc?.toFixed(0) ?? "-"}% &rarr; {seg.last_soc?.toFixed(0) ?? "-"}%
      </td>
      <td className="px-3 py-2">
        <a
          href={getSegmentTelemetryExportUrl(seg.segment_id)}
          download
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-colors"
          title="Download segment telemetry as Excel"
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 2v8M5 7l3 3 3-3M3 12h10" />
          </svg>
          xlsx
        </a>
      </td>
    </tr>
  );
}

export default function DataPage() {
  const { dates: availableDates, loading: datesLoading } = useDates();
  const { idleDates } = useIdleDates();
  const { dateFilter, setDateFilter } = useDateFilter();
  const [directionFilter, setDirectionFilter] = useState<string | undefined>();
  const [selectedSegment, setSelectedSegment] = useState<Segment | null>(null);
  const { segments, loading } = useSegments(
    dateFilter || undefined,
    directionFilter
  );
  const { weather, loading: weatherLoading } = useWeather(dateFilter || undefined);
  const { sessions: chargingSessions } = useChargingSessions();
  const [telemetryDialogOpen, setTelemetryDialogOpen] = useState(false);
  const [offDialogOpen, setOffDialogOpen] = useState(false);
  const [offDates, setOffDates] = useState<Set<string>>(new Set());

  // Fetch which dates have off-data available
  useEffect(() => {
    getOffDates()
      .then((dates) => setOffDates(new Set(dates)))
      .catch(() => setOffDates(new Set()));
  }, []);

  const hasOffData = !!dateFilter && offDates.has(dateFilter);

  // Charging sessions for the selected date
  const dateChargingSessions = chargingSessions.filter(
    (s) => s.date === dateFilter,
  );

  // Fetch all segment telemetries for energy breakdown
  const [segmentTelemetries, setSegmentTelemetries] = useState<
    { segment: Segment; telemetry: TelemetryRow[] }[]
  >([]);
  const [breakdownLoading, setBreakdownLoading] = useState(false);
  const [breakdownProgress, setBreakdownProgress] = useState("");

  useEffect(() => {
    if (!dateFilter || segments.length === 0) {
      setSegmentTelemetries([]);
      setBreakdownProgress("");
      return;
    }

    const controller = new AbortController();
    setBreakdownLoading(true);
    setBreakdownProgress(`Loading telemetry (0/${segments.length})...`);

    fetchBatched(
      segments.map((seg) => () =>
        getSegmentTelemetry(seg.segment_id, controller.signal)
          .then((telem) => ({ segment: seg, telemetry: telem }))
      ),
      3,
      (done, total) => {
        if (!controller.signal.aborted) setBreakdownProgress(`Loading telemetry (${done}/${total})...`);
      },
    )
      .then((data) => {
        if (!controller.signal.aborted) {
          setSegmentTelemetries(data.filter((d) => d.telemetry.length > 0));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setSegmentTelemetries([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) { setBreakdownLoading(false); setBreakdownProgress(""); }
      });

    return () => controller.abort();
  }, [dateFilter, segments]);

  // Build weather badge text for each segment
  function getWeatherBadge(seg: Segment): string | undefined {
    if (!weather || !weather.hourly_weather.length) return undefined;
    const depTime = seg.departure_time;
    if (!depTime) return undefined;
    try {
      const depDate = new Date(depTime);
      let bestHw = weather.hourly_weather[0];
      let bestDiff = Infinity;
      for (const hw of weather.hourly_weather) {
        const hwDate = new Date(hw.time);
        const diff = Math.abs(depDate.getTime() - hwDate.getTime());
        if (diff < bestDiff) {
          bestDiff = diff;
          bestHw = hw;
        }
      }
      const parts: string[] = [];
      if (bestHw.temperature_c != null) parts.push(`${bestHw.temperature_c.toFixed(0)}°C`);
      if (bestHw.wind_speed_kn != null) parts.push(`${bestHw.wind_speed_kn.toFixed(0)}kn`);
      return parts.length > 0 ? parts.join(", ") : undefined;
    } catch {
      return undefined;
    }
  }

  const dsSegments = segments.filter((s) => s.direction === "downstream");
  const usSegments = segments.filter((s) => s.direction === "upstream");

  const dsSummary = computeDirectionSummary(dsSegments);
  const usSummary = computeDirectionSummary(usSegments);
  const totalSummary = computeDirectionSummary(segments);

  const hasDate = !!dateFilter;
  const isIdle = hasDate && idleDates.has(dateFilter);
  const hasData = hasDate && !loading && segments.length > 0;

  // --- Export data memos ---

  const energySummaryExport = useMemo<ChartExportData | undefined>(() => {
    if (!hasData) return undefined;
    return {
      columns: [
        { header: "Direction", key: "direction", width: 14 },
        { header: "Trips", key: "trips", width: 8 },
        { header: "Distance (km)", key: "distance_km" },
        { header: "Motor Energy (kWh)", key: "motor_energy_kwh" },
        { header: "Motor Economy (kWh/km)", key: "motor_economy" },
        { header: "SOC Energy (kWh)", key: "soc_energy_kwh" },
        { header: "SOC Economy (kWh/km)", key: "soc_economy" },
        { header: "HV Battery (kWh)", key: "hv_energy_kwh" },
        { header: "HV Economy (kWh/km)", key: "hv_economy" },
        { header: "Duration (s)", key: "duration_seconds" },
      ],
      rows: [
        { direction: "Downstream", trips: dsSummary.trips, distance_km: +dsSummary.totalDist.toFixed(2), motor_energy_kwh: +dsSummary.totalMotorEnergy.toFixed(2), motor_economy: dsSummary.motorEconomy?.toFixed(2) ?? null, soc_energy_kwh: +dsSummary.totalSocEnergy.toFixed(2), soc_economy: dsSummary.socEconomy?.toFixed(2) ?? null, hv_energy_kwh: +dsSummary.totalHvEnergy.toFixed(2), hv_economy: dsSummary.hvEconomy?.toFixed(2) ?? null, duration_seconds: dsSummary.totalDuration },
        { direction: "Upstream", trips: usSummary.trips, distance_km: +usSummary.totalDist.toFixed(2), motor_energy_kwh: +usSummary.totalMotorEnergy.toFixed(2), motor_economy: usSummary.motorEconomy?.toFixed(2) ?? null, soc_energy_kwh: +usSummary.totalSocEnergy.toFixed(2), soc_economy: usSummary.socEconomy?.toFixed(2) ?? null, hv_energy_kwh: +usSummary.totalHvEnergy.toFixed(2), hv_economy: usSummary.hvEconomy?.toFixed(2) ?? null, duration_seconds: usSummary.totalDuration },
        { direction: "Total", trips: totalSummary.trips, distance_km: +totalSummary.totalDist.toFixed(2), motor_energy_kwh: +totalSummary.totalMotorEnergy.toFixed(2), motor_economy: totalSummary.motorEconomy?.toFixed(2) ?? null, soc_energy_kwh: +totalSummary.totalSocEnergy.toFixed(2), soc_economy: totalSummary.socEconomy?.toFixed(2) ?? null, hv_energy_kwh: +totalSummary.totalHvEnergy.toFixed(2), hv_economy: totalSummary.hvEconomy?.toFixed(2) ?? null, duration_seconds: totalSummary.totalDuration },
      ],
      sheetName: "Energy Summary",
    };
  }, [hasData, dsSummary, usSummary, totalSummary]);

  const powerSpeedExport = useMemo<ChartExportData | undefined>(() => {
    if (!hasData) return undefined;
    return {
      columns: [
        { header: "Metric", key: "metric", width: 14 },
        { header: "DS Avg", key: "ds_avg" },
        { header: "DS Min", key: "ds_min" },
        { header: "DS Max", key: "ds_max" },
        { header: "US Avg", key: "us_avg" },
        { header: "US Min", key: "us_min" },
        { header: "US Max", key: "us_max" },
      ],
      rows: [
        { metric: "Power (kW)", ds_avg: +dsSummary.avgPwr.toFixed(1), ds_min: +dsSummary.minPwr.toFixed(1), ds_max: +dsSummary.maxPwr.toFixed(1), us_avg: +usSummary.avgPwr.toFixed(1), us_min: +usSummary.minPwr.toFixed(1), us_max: +usSummary.maxPwr.toFixed(1) },
        { metric: "Speed (kn)", ds_avg: +dsSummary.avgSpd.toFixed(1), ds_min: +dsSummary.minSpd.toFixed(1), ds_max: +dsSummary.maxSpd.toFixed(1), us_avg: +usSummary.avgSpd.toFixed(1), us_min: +usSummary.minSpd.toFixed(1), us_max: +usSummary.maxSpd.toFixed(1) },
      ],
      sheetName: "Power & Speed",
    };
  }, [hasData, dsSummary, usSummary]);

  const segmentsExport = useMemo<ChartExportData | undefined>(() => {
    if (!hasData) return undefined;
    return {
      columns: [
        { header: "Segment ID", key: "segment_id", width: 14 },
        { header: "From", key: "departure_station", width: 14 },
        { header: "To", key: "arrival_station", width: 14 },
        { header: "Direction", key: "direction", width: 12 },
        { header: "Distance (km)", key: "distance_km" },
        { header: "Avg Speed (kn)", key: "avg_speed" },
        { header: "Motor Energy (kWh)", key: "motor_energy_kwh" },
        { header: "Economy (kWh/km)", key: "economy" },
        { header: "SOC Energy (kWh)", key: "soc_energy_kwh" },
        { header: "Duration (s)", key: "duration_seconds" },
        { header: "SOC Start (%)", key: "first_soc" },
        { header: "SOC End (%)", key: "last_soc" },
      ],
      rows: segments.map((seg) => ({
        segment_id: seg.segment_id,
        departure_station: seg.departure_station,
        arrival_station: seg.arrival_station,
        direction: seg.direction,
        distance_km: seg.distance_km?.toFixed(2) ?? null,
        avg_speed: seg.avg_speed?.toFixed(1) ?? null,
        motor_energy_kwh: seg.motor_energy_kwh?.toFixed(2) ?? null,
        economy: seg.energy_economy_kwh_per_km?.toFixed(2) ?? null,
        soc_energy_kwh: seg.soc_energy_kwh?.toFixed(2) ?? null,
        duration_seconds: seg.duration_seconds ?? null,
        first_soc: seg.first_soc?.toFixed(1) ?? null,
        last_soc: seg.last_soc?.toFixed(1) ?? null,
      })),
      sheetName: "Segments",
    };
  }, [hasData, segments]);

  const economyExport = useMemo<ChartExportData | undefined>(() => {
    if (!hasData) return undefined;
    const filteredSegs = segments.filter(
      (s) => s.energy_economy_kwh_per_km != null && s.energy_economy_kwh_per_km > 0,
    );
    return {
      columns: [
        { header: "Segment", key: "segment", width: 30 },
        { header: "Downstream (kWh/km)", key: "downstream_economy" },
        { header: "Upstream (kWh/km)", key: "upstream_economy" },
      ],
      rows: filteredSegs.map((seg) => ({
        segment: `${seg.departure_station} - ${seg.arrival_station}`,
        downstream_economy: seg.direction === "downstream"
          ? +(seg.energy_economy_kwh_per_km!.toFixed(2)) : null,
        upstream_economy: seg.direction === "upstream"
          ? +(seg.energy_economy_kwh_per_km!.toFixed(2)) : null,
      })),
      sheetName: "Energy Economy",
      chartSpec: {
        type: "bar" as const,
        style: "grouped" as const,
        title: "Energy Economy by Segment",
        categories_key: "segment",
        series: [
          { key: "downstream_economy", label: "Downstream", color: "22C55E" },
          { key: "upstream_economy", label: "Upstream", color: "EAB308" },
        ],
        y_axis_title: "kWh/km",
      },
    };
  }, [hasData, segments]);

  const movementExport = useMemo<ChartExportData | undefined>(() => {
    if (segmentTelemetries.length === 0) return undefined;
    const empty = () => ({
      forward: 0, maneuvering: 0, reversing: 0, stopped: 0, total: 0,
      forward_time: 0, maneuvering_time: 0, reversing_time: 0, stopped_time: 0, total_time: 0,
    });
    const allB = empty();
    for (const { segment, telemetry } of segmentTelemetries) {
      const b = computeBreakdown(telemetry, segment.direction);
      for (const k of ["forward", "maneuvering", "reversing", "stopped", "total",
        "forward_time", "maneuvering_time", "reversing_time", "stopped_time", "total_time"] as const) {
        (allB as Record<string, number>)[k] += b[k];
      }
    }
    if (allB.total === 0) return undefined;
    const ePct = (v: number) => +((v / allB.total) * 100).toFixed(1);
    const tPct = (v: number) => +((v / allB.total_time) * 100).toFixed(1);
    return {
      columns: [
        { header: "State", key: "state", width: 16 },
        { header: "Energy (kWh)", key: "energy_kwh" },
        { header: "Energy %", key: "energy_pct" },
        { header: "Time (min)", key: "time_min" },
        { header: "Time %", key: "time_pct" },
      ],
      rows: [
        { state: "Forward", energy_kwh: +allB.forward.toFixed(2), energy_pct: ePct(allB.forward), time_min: +(allB.forward_time * 60).toFixed(1), time_pct: tPct(allB.forward_time) },
        { state: "Maneuvering", energy_kwh: +allB.maneuvering.toFixed(2), energy_pct: ePct(allB.maneuvering), time_min: +(allB.maneuvering_time * 60).toFixed(1), time_pct: tPct(allB.maneuvering_time) },
        { state: "Reversing", energy_kwh: +allB.reversing.toFixed(2), energy_pct: ePct(allB.reversing), time_min: +(allB.reversing_time * 60).toFixed(1), time_pct: tPct(allB.reversing_time) },
        { state: "Stopped", energy_kwh: +allB.stopped.toFixed(2), energy_pct: ePct(allB.stopped), time_min: +(allB.stopped_time * 60).toFixed(1), time_pct: tPct(allB.stopped_time) },
      ],
      sheetName: "Movement State Energy",
      chartSpec: {
        type: "bar" as const,
        style: "grouped" as const,
        title: "Energy by Movement State (All Trips)",
        categories_key: "state",
        series: [
          { key: "energy_pct", label: "Energy (%)", color: "3B82F6" },
          { key: "time_pct", label: "Time (%)", color: "38BDF8" },
        ],
        y_axis_title: "Percentage (%)",
      },
    };
  }, [segmentTelemetries]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Trip Data</h2>
          <p className="text-muted-foreground">
            {hasDate
              ? `${segments.length} segments found`
              : "Select a date to view trip data"}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {hasDate && (
            <select
              value={directionFilter || ""}
              onChange={(e) =>
                setDirectionFilter(e.target.value || undefined)
              }
              className="rounded-md border border-input bg-background px-3 py-1 text-sm"
            >
              <option value="">All directions</option>
              <option value="downstream">Downstream</option>
              <option value="upstream">Upstream</option>
            </select>
          )}
          {hasData && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setTelemetryDialogOpen(true)}
              >
                Export Telemetry
              </Button>
              <Button variant="outline" size="sm" asChild>
                <a href={getExportUrl(dateFilter, "excel")} download>
                  Export Statistics
                </a>
              </Button>
              {hasOffData && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setOffDialogOpen(true)}
                >
                  Export Off Data
                </Button>
              )}
              {dateChargingSessions.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    exportToExcel(
                      `charging-${dateFilter}.xlsx`,
                      [
                        { header: "Date", key: "date", width: 12 },
                        { header: "Session ID", key: "session_id", width: 14 },
                        { header: "Start Time", key: "start_time", width: 22 },
                        { header: "End Time", key: "end_time", width: 22 },
                        { header: "Duration (min)", key: "duration_minutes" },
                        { header: "SOC Start (%)", key: "soc_start" },
                        { header: "SOC End (%)", key: "soc_end" },
                        { header: "Energy Added (kWh)", key: "energy_added_kwh" },
                        { header: "Avg Power (kW)", key: "avg_power_kw" },
                        { header: "Peak Power (kW)", key: "peak_power_kw" },
                        { header: "Avg Port Temp (C)", key: "avg_port_temp_c" },
                        { header: "Avg Stbd Temp (C)", key: "avg_stbd_temp_c" },
                        { header: "Port SoH", key: "port_soh" },
                        { header: "Stbd SoH", key: "stbd_soh" },
                      ],
                      dateChargingSessions as unknown as Record<string, unknown>[],
                      "Charging Sessions",
                    );
                  }}
                >
                  Export Charging
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      <StepIndicator
        steps={[
          { label: "Pick a date", completed: hasDate, active: !hasDate },
          { label: "Browse data", completed: false, active: hasDate },
        ]}
      />

      <CalendarGrid
        availableDates={availableDates}
        value={dateFilter}
        onChange={setDateFilter}
        mode="single"
        defaultCollapsed={!!dateFilter}
        loading={datesLoading}
      />

      {/* Date selected but loading */}
      {hasDate && loading && (
        <div className="space-y-4">
          {/* Summary card skeletons */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Card key={i}>
                <CardContent className="pt-4 space-y-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-8 w-32" />
                </CardContent>
              </Card>
            ))}
          </div>
          {/* Table skeletons */}
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      )}

      {/* Idle date banner */}
      {isIdle && hasData && (
        <Card className="border-yellow-500/30 bg-yellow-500/5">
          <CardContent className="py-4 flex items-center gap-3">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-yellow-500 shrink-0">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <div>
              <p className="text-sm font-medium text-yellow-500">Non-operating day</p>
              <p className="text-xs text-muted-foreground">
                The ferry did not make any trips on this date. Telemetry data shown is from the vessel while docked/idle.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Date selected but no data */}
      {hasDate && !loading && segments.length === 0 && (
        <Card>
          <CardContent className="py-8">
            <EmptyState
              icon={
                <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                  <line x1="12" y1="18" x2="12" y2="12" />
                  <line x1="9" y1="15" x2="15" y2="15" />
                </svg>
              }
              message="No data for this date"
              description="No trip data has been processed for this date. Upload and process a CSV file first."
              actionLabel="Go to Upload"
              actionHref="/"
            />
          </CardContent>
        </Card>
      )}

      {/* Summary cards */}
      {hasData && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <Card>
            <CardContent className="pt-4">
              <p className="text-sm text-muted-foreground">Total Trips</p>
              <p className="text-2xl font-bold">
                {totalSummary.trips}
                <span className="text-sm font-normal ml-2">
                  ({dsSummary.trips} DS / {usSummary.trips} US)
                </span>
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <p className="text-sm text-muted-foreground">Total Distance</p>
              <p className="text-2xl font-bold">
                {totalSummary.totalDist.toFixed(1)} km
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <p className="text-sm text-muted-foreground">Motor Energy</p>
              <p className="text-2xl font-bold">
                {totalSummary.totalMotorEnergy.toFixed(1)} kWh
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <p className="text-sm text-muted-foreground">Total Duration</p>
              <p className="text-2xl font-bold">
                {formatDuration(totalSummary.totalDuration)}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Weather Card */}
      {hasDate && (
        <WeatherCard weather={weather} loading={weatherLoading} />
      )}

      {/* Direction-level Energy Summary */}
      {hasData && (
        <ChartCard title="Energy Summary by Direction" filename={`energy-summary-${dateFilter}`} exportData={energySummaryExport} dataOnly>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b-2 border-border">
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Direction</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Trips</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Distance (km)</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Motor Energy (kWh)</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Motor Economy (kWh/km)</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">SOC Energy (kWh)</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">SOC Economy (kWh/km)</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">HV Battery (kWh)</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">HV Economy (kWh/km)</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { label: "Downstream", data: dsSummary, color: "text-green-400" },
                    { label: "Upstream", data: usSummary, color: "text-yellow-400" },
                    { label: "Total", data: totalSummary, color: "font-bold" },
                  ].map(({ label, data, color }) => (
                    <tr key={label} className="border-b border-border">
                      <td className={`px-3 py-2 text-sm ${color}`}>{label}</td>
                      <td className="px-3 py-2 text-sm font-mono">{data.trips}</td>
                      <td className="px-3 py-2 text-sm font-mono">{fmtNum(data.totalDist)}</td>
                      <td className="px-3 py-2 text-sm font-mono">{fmtNum(data.totalMotorEnergy)}</td>
                      <td className="px-3 py-2 text-sm font-mono">{fmtNum(data.motorEconomy)}</td>
                      <td className="px-3 py-2 text-sm font-mono">{fmtNum(data.totalSocEnergy)}</td>
                      <td className="px-3 py-2 text-sm font-mono">{fmtNum(data.socEconomy)}</td>
                      <td className="px-3 py-2 text-sm font-mono">{fmtNum(data.totalHvEnergy)}</td>
                      <td className="px-3 py-2 text-sm font-mono">{fmtNum(data.hvEconomy)}</td>
                      <td className="px-3 py-2 text-sm font-mono">{formatDuration(data.totalDuration)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
        </ChartCard>
      )}

      {/* Power & Speed Comparison by Direction */}
      {hasData && (
        <ChartCard title="Power & Speed Comparison by Direction" filename={`power-speed-${dateFilter}`} exportData={powerSpeedExport} dataOnly>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b-2 border-border">
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Metric</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground text-green-400">DS Avg</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground text-green-400">DS Min</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground text-green-400">DS Max</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground text-yellow-400">US Avg</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground text-yellow-400">US Min</th>
                    <th className="px-3 py-2 text-xs font-medium text-muted-foreground text-yellow-400">US Max</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-border">
                    <td className="px-3 py-2 text-sm font-medium">Power (kW)</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(dsSummary.avgPwr, 1)}</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(dsSummary.minPwr, 1)}</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(dsSummary.maxPwr, 1)}</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(usSummary.avgPwr, 1)}</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(usSummary.minPwr, 1)}</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(usSummary.maxPwr, 1)}</td>
                  </tr>
                  <tr className="border-b border-border">
                    <td className="px-3 py-2 text-sm font-medium">Speed (kn)</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(dsSummary.avgSpd, 1)}</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(dsSummary.minSpd, 1)}</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(dsSummary.maxSpd, 1)}</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(usSummary.avgSpd, 1)}</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(usSummary.minSpd, 1)}</td>
                    <td className="px-3 py-2 text-sm font-mono">{fmtNum(usSummary.maxSpd, 1)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
        </ChartCard>
      )}

      {/* Segment table */}
      {hasData && (
      <ChartCard title="Segments" filename={`segments-${dateFilter}`} exportData={segmentsExport} dataOnly>
        <div>
            <>
              {/* Mobile card view */}
              <div className="sm:hidden space-y-2">
                {segments.map((seg) => (
                  <SegmentCard key={seg.segment_id} seg={seg} onClick={() => setSelectedSegment(seg)} weatherBadge={getWeatherBadge(seg)} />
                ))}
              </div>
              {/* Desktop table view */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b-2 border-border">
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">ID</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">From</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">To</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Dir</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Dist (km)</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Avg Speed</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Energy (kWh)</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Economy</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">SOC Energy</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Duration</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">SOC</th>
                      <th className="px-3 py-2 text-xs font-medium text-muted-foreground">Data</th>
                    </tr>
                  </thead>
                  <tbody>
                    {segments.map((seg) => (
                      <SegmentRow key={seg.segment_id} seg={seg} onClick={() => setSelectedSegment(seg)} />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
        </div>
      </ChartCard>
      )}

      {/* Energy Economy Chart */}
      {hasData && (
        <ChartCard title="Energy Economy by Segment" filename={`energy-economy-${dateFilter}`} exportData={economyExport}>
            <EconomyChart segments={segments} />
        </ChartCard>
      )}

      {/* Energy by Movement State */}
      {hasData && (
        <ChartCard title="Energy by Movement State" filename={`movement-state-${dateFilter}`} exportData={movementExport}>
            {breakdownLoading ? (
              <div className="relative">
                <Skeleton className="h-[300px] w-full" />
                <div className="absolute inset-0 flex items-center justify-center">
                  <p className="text-sm text-muted-foreground animate-pulse">{breakdownProgress || "Loading..."}</p>
                </div>
              </div>
            ) : segmentTelemetries.length > 0 ? (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div>
                  <h4 className="text-sm font-medium mb-3">All Trips</h4>
                  <FullRideEnergyBreakdown segmentData={segmentTelemetries} />
                </div>
                <div>
                  <h4 className="text-sm font-medium mb-3 text-green-400">Downstream</h4>
                  <FullRideEnergyBreakdown
                    segmentData={segmentTelemetries.filter(
                      (d) => d.segment.direction === "downstream"
                    )}
                  />
                </div>
                <div>
                  <h4 className="text-sm font-medium mb-3 text-yellow-400">Upstream</h4>
                  <FullRideEnergyBreakdown
                    segmentData={segmentTelemetries.filter(
                      (d) => d.segment.direction === "upstream"
                    )}
                  />
                </div>
              </div>
            ) : (
              <p className="text-muted-foreground text-center py-4">
                No telemetry data available for energy breakdown
              </p>
            )}
        </ChartCard>
      )}

      {/* Segment Detail (charts) */}
      {selectedSegment && (
        <SegmentDetail
          segment={selectedSegment}
          onClose={() => setSelectedSegment(null)}
        />
      )}

      {/* Telemetry Export Dialog */}
      {dateFilter && (
        <TelemetryExportDialog
          open={telemetryDialogOpen}
          onOpenChange={setTelemetryDialogOpen}
          dateFilter={dateFilter}
        />
      )}

      {/* Off Data Export Dialog */}
      {dateFilter && hasOffData && (
        <OffDataExportDialog
          open={offDialogOpen}
          onOpenChange={setOffDialogOpen}
          dateFilter={dateFilter}
        />
      )}
    </div>
  );
}
