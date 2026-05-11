"use client";

import { useMemo } from "react";
import type { ChartExportData } from "@/components/compare/ChartCard";
import { Skeleton } from "@/components/ui/skeleton";
import { CalendarGrid } from "@/components/CalendarGrid";
import { StepIndicator } from "@/components/StepIndicator";
import { ChartCard } from "@/components/compare/ChartCard";
import { SocCurveChart } from "@/components/charging/SocCurveChart";
import { PowerTimelineChart } from "@/components/charging/PowerTimelineChart";
import { TemperatureChart } from "@/components/charging/TemperatureChart";
import { SessionSummaryCards } from "@/components/charging/SessionSummaryCards";
import { useDates, useChargingDates, useChargingSessions, useChargingTelemetry } from "@/lib/hooks";
import { useDateFilter } from "@/lib/DateContext";

export default function ChargingPage() {
  const { dates: availableDates, loading: datesLoading } = useDates();
  const { dateFilter, setDateFilter } = useDateFilter();
  const { dates: chargingDates } = useChargingDates();
  const { sessions, loading: sessionsLoading } = useChargingSessions();
  const { telemetry, loading: telemetryLoading } = useChargingTelemetry(dateFilter || undefined);

  const selectedSession = useMemo(
    () => sessions.find((s) => s.date === dateFilter) ?? null,
    [sessions, dateFilter],
  );

  const loading = sessionsLoading || telemetryLoading;

  const socExport = useMemo((): ChartExportData | undefined => {
    if (telemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "SOC (%)", key: "soc_percent" },
      ],
      rows: telemetry as unknown as Record<string, unknown>[],
      sheetName: "SOC Curve",
      chartSpec: {
        type: "line" as const,
        title: "Charging SOC vs Time",
        categories_key: "timestamp",
        series: [
          { key: "soc_percent", label: "SOC (%)", color: "22C55E" },
        ],
        y_axis_title: "SOC (%)",
      },
    };
  }, [telemetry]);

  const powerExport = useMemo((): ChartExportData | undefined => {
    if (telemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "Charger Power (kW)", key: "charger_power_kw" },
      ],
      rows: telemetry as unknown as Record<string, unknown>[],
      sheetName: "Charger Power",
      chartSpec: {
        type: "line" as const,
        title: "Charger Power Output vs Time",
        categories_key: "timestamp",
        series: [
          { key: "charger_power_kw", label: "Power (kW)", color: "F97316" },
        ],
        y_axis_title: "Power (kW)",
      },
    };
  }, [telemetry]);

  const tempExport = useMemo((): ChartExportData | undefined => {
    if (telemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "Port Temp (C)", key: "port_temp_c" },
        { header: "Stbd Temp (C)", key: "stbd_temp_c" },
      ],
      rows: telemetry as unknown as Record<string, unknown>[],
      sheetName: "Battery Temp",
      chartSpec: {
        type: "line" as const,
        title: "Battery Temperature vs Time",
        categories_key: "timestamp",
        series: [
          { key: "port_temp_c", label: "Port Temp (C)", color: "EF4444" },
          { key: "stbd_temp_c", label: "Stbd Temp (C)", color: "3B82F6" },
        ],
        y_axis_title: "Temperature (C)",
      },
    };
  }, [telemetry]);

  // Format date for display (YYYY-MM-DD → readable)
  const formattedDate = dateFilter || "";

  return (
    <div className="container mx-auto px-4 py-6 space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Charging Overview</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Shore-side charging data for the E-Ferry battery system
        </p>
      </div>

      <StepIndicator
        steps={[
          { label: "Pick a date", completed: !!dateFilter, active: !dateFilter },
          { label: "View charging", completed: false, active: !!dateFilter },
        ]}
      />

      <CalendarGrid
        availableDates={availableDates}
        extraDates={chargingDates}
        value={dateFilter}
        onChange={setDateFilter}
        mode="single"
        defaultCollapsed={!!dateFilter}
        loading={datesLoading}
      />

      {sessionsLoading && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      )}

      {/* No sessions at all */}
      {!sessionsLoading && sessions.length === 0 && (
        <div className="rounded-lg border border-border bg-card p-8 text-center text-muted-foreground">
          <p className="text-lg font-medium">No charging data available yet</p>
          <p className="text-sm mt-2">
            Upload off-data CSV files (with <code className="bg-muted px-1 rounded">_off</code> in the filename) from the{" "}
            <a href="/" className="text-primary underline underline-offset-2 hover:text-primary/80">Upload page</a>.
          </p>
        </div>
      )}

      {!sessionsLoading && sessions.length > 0 && (
        <div className="space-y-6">
          <SessionSummaryCards session={selectedSession} />

          {telemetryLoading && (
            <div className="space-y-6">
              <Skeleton className="h-80" />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Skeleton className="h-80" />
                <Skeleton className="h-80" />
              </div>
            </div>
          )}

          {!loading && dateFilter && telemetry.length > 0 && (
            <>
              <ChartCard title="State of Charge" filename={`soc-curve-${dateFilter}`} exportData={socExport}>
                <SocCurveChart data={telemetry} />
              </ChartCard>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <ChartCard title="Charger Power Output" filename={`charger-power-${dateFilter}`} exportData={powerExport}>
                  <PowerTimelineChart data={telemetry} />
                </ChartCard>
                <ChartCard title="Battery Temperature" filename={`battery-temp-${dateFilter}`} exportData={tempExport}>
                  <TemperatureChart data={telemetry} />
                </ChartCard>
              </div>
            </>
          )}

          {/* Date selected but no charging data for it */}
          {!loading && dateFilter && telemetry.length === 0 && (
            <div className="rounded-lg border border-border bg-card p-8 text-center text-muted-foreground">
              <p className="text-sm">
                No charging data for <span className="font-mono font-medium">{formattedDate}</span>.{" "}
                Upload off-data CSV files (with <code className="bg-muted px-1 rounded">_off</code> in the filename) from the{" "}
                <a href="/" className="text-primary underline underline-offset-2 hover:text-primary/80">Upload page</a>.
              </p>
            </div>
          )}

          {/* No date selected — calendar above handles this */}
        </div>
      )}
    </div>
  );
}
