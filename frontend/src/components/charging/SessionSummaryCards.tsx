"use client";

import { memo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import type { ChargingSession } from "@/lib/api";

interface Props {
  session: ChargingSession | null;
}

interface MetricProps {
  label: string;
  value: string;
  unit?: string;
}

function MetricCard({ label, value, unit }: MetricProps) {
  return (
    <Card>
      <CardContent className="pt-4 pb-3 px-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-xl font-bold mt-0.5">
          {value}
          {unit && <span className="text-sm font-normal text-muted-foreground ml-1">{unit}</span>}
        </p>
      </CardContent>
    </Card>
  );
}

function fmt(val: number | null | undefined, decimals = 1): string {
  return val != null ? val.toFixed(decimals) : "—";
}

function fmtDuration(minutes: number | null | undefined): string {
  if (minutes == null) return "—";
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export const SessionSummaryCards = memo(function SessionSummaryCards({ session }: Props) {
  if (!session) {
    return (
      <div className="text-sm text-muted-foreground">
        Select a date to view session details.
      </div>
    );
  }

  const socDelta = session.soc_start != null && session.soc_end != null
    ? session.soc_end - session.soc_start
    : null;

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
      <MetricCard label="Energy Added" value={fmt(session.energy_added_kwh)} unit="kWh" />
      <MetricCard label="Duration" value={fmtDuration(session.duration_minutes)} />
      <MetricCard
        label="SOC Change"
        value={socDelta != null ? `${fmt(session.soc_start, 0)}→${fmt(session.soc_end, 0)}` : "—"}
        unit="%"
      />
      <MetricCard label="Avg Power" value={fmt(session.avg_power_kw)} unit="kW" />
      <MetricCard label="Peak Power" value={fmt(session.peak_power_kw)} unit="kW" />
      <MetricCard
        label="Avg Temp (P/S)"
        value={`${fmt(session.avg_port_temp_c, 0)}/${fmt(session.avg_stbd_temp_c, 0)}`}
        unit="°C"
      />
      <MetricCard
        label="SoH (P/S)"
        value={`${fmt(session.port_soh, 1)}/${fmt(session.stbd_soh, 1)}`}
        unit="%"
      />
    </div>
  );
});
