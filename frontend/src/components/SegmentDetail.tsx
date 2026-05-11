"use client";

import { useEffect, useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { getSegmentTelemetry, type Segment, type TelemetryRow } from "@/lib/api";
import { PowerChart } from "@/components/charts/PowerChart";
import { SOCChart } from "@/components/charts/SOCChart";
import { SpeedChart } from "@/components/charts/SpeedChart";
import { SingleTripEnergyBreakdown, computeBreakdown } from "@/components/charts/EnergyBreakdown";
import { ChartCard, type ChartExportData } from "@/components/ChartCard";

interface Props {
  segment: Segment;
  onClose: () => void;
}

export function SegmentDetail({ segment, onClose }: Props) {
  const [telemetry, setTelemetry] = useState<TelemetryRow[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    getSegmentTelemetry(segment.segment_id)
      .then(setTelemetry)
      .catch(() => setTelemetry(null))
      .finally(() => setLoading(false));
  }, [segment.segment_id]);

  const filePrefix = segment.segment_id;

  const powerExport = useMemo<ChartExportData | undefined>(() => {
    if (!telemetry || telemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "Combined Power (kW)", key: "combined_power" },
        { header: "Port Power (kW)", key: "port_power" },
        { header: "Stbd Power (kW)", key: "stbd_power" },
      ],
      rows: telemetry.map((r) => ({
        timestamp: r.timestamp,
        combined_power: +r.motor_power_combined.toFixed(2),
        port_power: +r.port_motor_power.toFixed(2),
        stbd_power: +r.stbd_motor_power.toFixed(2),
      })),
      sheetName: "Motor Power",
      chartSpec: {
        type: "line" as const,
        title: "Motor Power vs Time",
        categories_key: "timestamp",
        series: [
          { key: "combined_power", label: "Combined (kW)", color: "F97316" },
          { key: "port_power", label: "Port (kW)", color: "3B82F6" },
          { key: "stbd_power", label: "Stbd (kW)", color: "22C55E" },
        ],
        y_axis_title: "Power (kW)",
      },
    };
  }, [telemetry]);

  const socExport = useMemo<ChartExportData | undefined>(() => {
    if (!telemetry || telemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "SOC (%)", key: "soc_percent" },
        { header: "HV Battery (kWh)", key: "hv_battery_kwh" },
      ],
      rows: telemetry.map((r) => ({
        timestamp: r.timestamp,
        soc_percent: +r.soc_percent.toFixed(2),
        hv_battery_kwh: +r.hv_battery_capacity.toFixed(2),
      })),
      sheetName: "Battery SOC",
      chartSpec: {
        type: "line" as const,
        title: "Battery SOC vs Time",
        categories_key: "timestamp",
        series: [
          { key: "soc_percent", label: "SOC (%)", color: "22C55E" },
          { key: "hv_battery_kwh", label: "HV Battery (kWh)", color: "3B82F6" },
        ],
        y_axis_title: "SOC (%) / kWh",
      },
    };
  }, [telemetry]);

  const speedExport = useMemo<ChartExportData | undefined>(() => {
    if (!telemetry || telemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "Speed (kn)", key: "speed" },
      ],
      rows: telemetry.map((r) => ({
        timestamp: r.timestamp,
        speed: +r.speed_over_ground.toFixed(2),
      })),
      sheetName: "Speed",
      chartSpec: {
        type: "line" as const,
        title: "Speed vs Time",
        categories_key: "timestamp",
        series: [
          { key: "speed", label: "Speed (kn)", color: "3B82F6" },
        ],
        y_axis_title: "Speed (kn)",
      },
    };
  }, [telemetry]);

  const movementExport = useMemo<ChartExportData | undefined>(() => {
    if (!telemetry || telemetry.length < 2) return undefined;
    const b = computeBreakdown(telemetry, segment.direction);
    if (b.total === 0) return undefined;
    const ePct = (v: number) => b.total > 0 ? +((v / b.total) * 100).toFixed(1) : 0;
    const tPct = (v: number) => b.total_time > 0 ? +((v / b.total_time) * 100).toFixed(1) : 0;
    return {
      columns: [
        { header: "State", key: "state", width: 20 },
        { header: "Energy (kWh)", key: "energy_kwh" },
        { header: "Energy %", key: "energy_pct" },
        { header: "Time (min)", key: "time_min" },
        { header: "Time %", key: "time_pct" },
      ],
      rows: [
        { state: "Forward", energy_kwh: +b.forward.toFixed(2), energy_pct: ePct(b.forward), time_min: +(b.forward_time * 60).toFixed(1), time_pct: tPct(b.forward_time) },
        { state: "Maneuvering", energy_kwh: +b.maneuvering.toFixed(2), energy_pct: ePct(b.maneuvering), time_min: +(b.maneuvering_time * 60).toFixed(1), time_pct: tPct(b.maneuvering_time) },
        { state: "Reversing", energy_kwh: +b.reversing.toFixed(2), energy_pct: ePct(b.reversing), time_min: +(b.reversing_time * 60).toFixed(1), time_pct: tPct(b.reversing_time) },
        { state: "Stopped", energy_kwh: +b.stopped.toFixed(2), energy_pct: ePct(b.stopped), time_min: +(b.stopped_time * 60).toFixed(1), time_pct: tPct(b.stopped_time) },
      ],
      sheetName: "Movement State",
      chartSpec: {
        type: "bar" as const,
        style: "grouped" as const,
        title: "Energy by Movement State",
        categories_key: "state",
        series: [
          { key: "energy_pct", label: "Energy (%)", color: "3B82F6" },
          { key: "time_pct", label: "Time (%)", color: "38BDF8" },
        ],
        y_axis_title: "Percentage (%)",
      },
    };
  }, [telemetry, segment.direction]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-bold">
            {segment.departure_station} &rarr; {segment.arrival_station}
          </h3>
          <Badge
            variant={
              segment.direction === "downstream" ? "default" : "secondary"
            }
          >
            {segment.direction}
          </Badge>
        </div>
        <button
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground text-sm"
        >
          Close
        </button>
      </div>

      {/* Stats summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        <div className="bg-muted/50 rounded p-3">
          <p className="text-muted-foreground">Distance</p>
          <p className="font-bold">{segment.distance_km?.toFixed(2)} km</p>
        </div>
        <div className="bg-muted/50 rounded p-3">
          <p className="text-muted-foreground">Energy</p>
          <p className="font-bold">{segment.motor_energy_kwh?.toFixed(2)} kWh</p>
        </div>
        <div className="bg-muted/50 rounded p-3">
          <p className="text-muted-foreground">Economy</p>
          <p className="font-bold">
            {segment.energy_economy_kwh_per_km?.toFixed(2)} kWh/km
          </p>
        </div>
        <div className="bg-muted/50 rounded p-3">
          <p className="text-muted-foreground">SOC</p>
          <p className="font-bold">
            {segment.first_soc?.toFixed(0)}% &rarr; {segment.last_soc?.toFixed(0)}%
          </p>
        </div>
      </div>

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-[300px] w-full" />
          <Skeleton className="h-[300px] w-full" />
        </div>
      ) : telemetry && telemetry.length > 0 ? (
        <>
          <ChartCard title="Motor Power vs Time" filename={`${filePrefix}-power`} exportData={powerExport}>
            <PowerChart data={telemetry} />
          </ChartCard>

          <ChartCard title="Battery SOC vs Time" filename={`${filePrefix}-soc`} exportData={socExport}>
            <SOCChart data={telemetry} />
          </ChartCard>

          <ChartCard title="Speed vs Time" filename={`${filePrefix}-speed`} exportData={speedExport}>
            <SpeedChart data={telemetry} />
          </ChartCard>

          {telemetry.length > 1 && (
            <ChartCard title="Energy by Movement State" filename={`${filePrefix}-movement`} exportData={movementExport}>
              <SingleTripEnergyBreakdown
                telemetry={telemetry}
                direction={segment.direction}
              />
            </ChartCard>
          )}
        </>
      ) : (
        <p className="text-muted-foreground text-center py-8">
          No telemetry data available
        </p>
      )}
    </div>
  );
}
