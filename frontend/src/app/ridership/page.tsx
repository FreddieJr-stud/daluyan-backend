"use client";

import { useMemo } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import type { ChartExportData } from "@/components/compare/ChartCard";
import { CalendarGrid } from "@/components/CalendarGrid";
import { StepIndicator } from "@/components/StepIndicator";
import { ChartCard } from "@/components/compare/ChartCard";
import { DailyRidershipChart } from "@/components/ridership/DailyRidershipChart";
import { StationFlowChart } from "@/components/ridership/StationFlowChart";
import { PassengerTimelineChart } from "@/components/ridership/PassengerTimelineChart";
import { PassengerEconomyScatter } from "@/components/ridership/PassengerEconomyScatter";
import { useDates, useRidershipDates, useRidershipSummary } from "@/lib/hooks";
import { useDateFilter } from "@/lib/DateContext";

export default function RidershipPage() {
  const { dates: availableDates, loading: datesLoading } = useDates();
  const { dateFilter, setDateFilter } = useDateFilter();
  const { dates: ridershipDates } = useRidershipDates();
  const { dailySummary, stationSummary, segments, loading } = useRidershipSummary();

  const dailyExport = useMemo((): ChartExportData | undefined => {
    if (dailySummary.length === 0) return undefined;
    return {
      columns: [
        { header: "Date", key: "date", width: 12 },
        { header: "Total Boardings", key: "total_boardings" },
        { header: "Total Alightings", key: "total_alightings" },
        { header: "Peak POB", key: "peak_pob" },
        { header: "Num Stops", key: "num_stops" },
      ],
      rows: dailySummary as unknown as Record<string, unknown>[],
      sheetName: "Daily Ridership",
      chartSpec: {
        type: "line" as const,
        title: "Daily Ridership Trend",
        categories_key: "date",
        series: [
          { key: "total_boardings", label: "Boardings", color: "22C55E" },
          { key: "total_alightings", label: "Alightings", color: "EF4444" },
          { key: "peak_pob", label: "Peak POB", color: "3B82F6" },
        ],
        y_axis_title: "Passengers",
      },
    };
  }, [dailySummary]);

  const stationExport = useMemo((): ChartExportData | undefined => {
    if (stationSummary.length === 0) return undefined;
    return {
      columns: [
        { header: "Station", key: "station", width: 20 },
        { header: "Total Loading", key: "total_loading" },
        { header: "Total Unloading", key: "total_unloading" },
        { header: "Net Flow", key: "net_flow" },
      ],
      rows: stationSummary as unknown as Record<string, unknown>[],
      sheetName: "Station Flow",
      chartSpec: {
        type: "bar" as const,
        style: "grouped" as const,
        title: "Station Passenger Flow",
        categories_key: "station",
        series: [
          { key: "total_loading", label: "Loading", color: "22C55E" },
          { key: "total_unloading", label: "Unloading", color: "EF4444" },
        ],
        y_axis_title: "Passengers",
      },
    };
  }, [stationSummary]);

  const passengerEconomyExport = useMemo((): ChartExportData | undefined => {
    if (segments.length === 0) return undefined;
    return {
      columns: [
        { header: "Date", key: "date", width: 12 },
        { header: "Direction", key: "direction" },
        { header: "Passengers", key: "passengers_on_board" },
        { header: "Economy (kWh/km)", key: "energy_economy_kwh_per_km" },
        { header: "Avg Speed (kn)", key: "avg_speed" },
        { header: "Distance (km)", key: "distance_km" },
      ],
      rows: segments as unknown as Record<string, unknown>[],
      sheetName: "Passenger Economy",
    };
  }, [segments]);

  return (
    <div className="container mx-auto px-4 py-6 space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Ridership Overview</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Passenger boarding and alighting data across ferry stations
        </p>
      </div>

      <StepIndicator
        steps={[
          { label: "Pick a date", completed: !!dateFilter, active: !dateFilter },
          { label: "Analyze ridership", completed: false, active: !!dateFilter },
        ]}
      />

      <CalendarGrid
        availableDates={availableDates}
        extraDates={ridershipDates}
        value={dateFilter}
        onChange={setDateFilter}
        mode="single"
        defaultCollapsed={!!dateFilter}
        loading={datesLoading}
      />

      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {["Loading daily trends...", "Loading station data...", "Loading segment data...", "Loading timeline..."].map((msg, i) => (
            <div key={i} className="relative">
              <Skeleton className="h-80" />
              <div className="absolute inset-0 flex items-center justify-center">
                <p className="text-sm text-muted-foreground animate-pulse">{msg}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && dailySummary.length === 0 && (
        <div className="rounded-lg border border-border bg-card p-8 text-center text-muted-foreground">
          <p className="text-lg font-medium">No ridership data available</p>
          <p className="text-sm mt-2">
            Import ridership data using the backend import script first.
          </p>
        </div>
      )}

      {!loading && dailySummary.length > 0 && (
        <div className="space-y-6">
          {/* Row 1: Daily Ridership Trend (full width) */}
          <ChartCard title="Daily Ridership Trend" filename="daily-ridership-trend" exportData={dailyExport}>
            <DailyRidershipChart data={dailySummary} />
          </ChartCard>

          {/* Row 2: Station Flow + Passenger Economy (side by side) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ChartCard title="Station Passenger Flow" filename="station-passenger-flow" exportData={stationExport}>
              <StationFlowChart data={stationSummary} />
            </ChartCard>

            <ChartCard title="Passenger Load vs Energy Economy" filename="passenger-vs-economy" exportData={passengerEconomyExport}>
              <PassengerEconomyScatter segments={segments} />
            </ChartCard>
          </div>

          {/* Row 3: Passenger Timeline (full width) — PNG only (data fetched internally) */}
          <ChartCard title="Passenger Timeline" filename="passenger-timeline">
            <PassengerTimelineChart selectedDate={dateFilter} />
          </ChartCard>
        </div>
      )}
    </div>
  );
}
