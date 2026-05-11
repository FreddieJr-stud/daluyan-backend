"use client";

import { useState, useMemo } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useDates,
  useIdleDates,
  useComparisonData,
  // useChargingSessions,
  // useChargingDates,
  // useMultiChargingTelemetry,
} from "@/lib/hooks";
// import { buildDateColorMap } from "@/components/compare/colors";
import { CalendarGrid } from "@/components/CalendarGrid";
import { StepIndicator } from "@/components/StepIndicator";
import { CalloutBanner } from "@/components/CalloutBanner";
import { ChartCard, type ChartExportData } from "@/components/compare/ChartCard";
import { RadarEconomyChart } from "@/components/compare/RadarEconomyChart";
import { DailyKPITable } from "@/components/compare/DailyKPITable";
import { SOCConsumptionOverlay } from "@/components/compare/SOCConsumptionOverlay";
import { MotionStateBarChart } from "@/components/compare/MotionStateBarChart";
import { EnergyDistributionChart } from "@/components/compare/MotionStateLineChart";
import { SpeedEconomyScatter } from "@/components/compare/SpeedEconomyScatter";
import { WeatherCorrelationScatter } from "@/components/compare/WeatherCorrelationScatter";
// import { SoHTrendChart } from "@/components/compare/SoHTrendChart";
// import { EnergyBalanceBarChart } from "@/components/compare/EnergyBalanceBarChart";
// import { ChargingPowerOverlay } from "@/components/compare/ChargingPowerOverlay";

export default function ComparePage() {
  const { dates: availableDates, loading: loadingDates } = useDates();
  const { idleDates } = useIdleDates();
  const [selectedDates, setSelectedDates] = useState<string[]>([]);

  const { data, loading } = useComparisonData(selectedDates);
  const hasEnoughDates = selectedDates.length >= 2;

  // Export data for each chart
  const radarExport = useMemo((): ChartExportData | undefined => {
    if (!data) return undefined;
    return {
      columns: [
        { header: "Date", key: "date", width: 12 },
        { header: "Total Trips", key: "total_trips" },
        { header: "Total Distance (km)", key: "total_distance_km" },
        { header: "Motor Energy (kWh)", key: "total_motor_energy_kwh" },
        { header: "SOC Energy (kWh)", key: "total_soc_energy_kwh" },
        { header: "Avg Economy (kWh/km)", key: "avg_energy_economy" },
        { header: "DS Trips", key: "downstream_trips" },
        { header: "US Trips", key: "upstream_trips" },
        { header: "DS Economy", key: "avg_downstream_economy" },
        { header: "US Economy", key: "avg_upstream_economy" },
      ],
      rows: data.daily_summaries as unknown as Record<string, unknown>[],
      sheetName: "Daily Summaries",
      chartSpec: {
        type: "bar" as const,
        style: "grouped" as const,
        title: "Daily Comparison",
        categories_key: "date",
        series: [
          { key: "total_distance_km", label: "Distance (km)", color: "3B82F6" },
          { key: "total_motor_energy_kwh", label: "Motor Energy (kWh)", color: "F97316" },
        ],
        y_axis_title: "km / kWh",
      },
    };
  }, [data]);

  const kpiExport = useMemo((): ChartExportData | undefined => {
    if (!data) return undefined;
    const rows = data.daily_summaries.map((s) => {
      const w = data.weather_summaries.find((ws) => ws.date === s.date);
      return {
        ...s,
        wind_avg_kn: w?.wind_avg_kn ?? null,
        temp_avg_c: w?.temp_avg_c ?? null,
      };
    });
    return {
      columns: [
        { header: "Date", key: "date", width: 12 },
        { header: "Trips", key: "total_trips" },
        { header: "Distance (km)", key: "total_distance_km" },
        { header: "Motor Energy (kWh)", key: "total_motor_energy_kwh" },
        { header: "Economy (kWh/km)", key: "avg_energy_economy" },
        { header: "Avg Wind (kn)", key: "wind_avg_kn" },
        { header: "Avg Temp (C)", key: "temp_avg_c" },
      ],
      rows: rows as unknown as Record<string, unknown>[],
      sheetName: "KPI Summary",
      chartSpec: {
        type: "bar" as const,
        style: "grouped" as const,
        title: "KPI Comparison by Date",
        categories_key: "date",
        series: [
          { key: "total_trips", label: "Trips", color: "3B82F6" },
          { key: "avg_energy_economy", label: "Economy (kWh/km)", color: "22C55E" },
        ],
        y_axis_title: "Count / kWh/km",
      },
    };
  }, [data]);

  const socExport = useMemo((): ChartExportData | undefined => {
    if (!data) return undefined;
    return {
      columns: [
        { header: "Date", key: "date", width: 12 },
        { header: "Direction", key: "direction" },
        { header: "Segment ID", key: "segment_id" },
        { header: "SOC Consumed (%)", key: "soc_consumed" },
        { header: "Distance (km)", key: "distance_km" },
        { header: "Economy (kWh/km)", key: "energy_economy_kwh_per_km" },
      ],
      rows: data.segments as unknown as Record<string, unknown>[],
      sheetName: "SOC Consumption",
    };
  }, [data]);

  const motionExport = useMemo((): ChartExportData | undefined => {
    if (!data) return undefined;
    return {
      columns: [
        { header: "Date", key: "date", width: 12 },
        { header: "Direction", key: "direction" },
        { header: "Forward (kWh)", key: "forward_kwh" },
        { header: "Maneuvering (kWh)", key: "maneuvering_kwh" },
        { header: "Stopped (kWh)", key: "stopped_kwh" },
        { header: "Forward Time (h)", key: "forward_time_hours" },
        { header: "Maneuvering Time (h)", key: "maneuvering_time_hours" },
        { header: "Stopped Time (h)", key: "stopped_time_hours" },
      ],
      rows: data.motion_state_energy as unknown as Record<string, unknown>[],
      sheetName: "Motion State Energy",
    };
  }, [data]);

  const speedExport = useMemo((): ChartExportData | undefined => {
    if (!data) return undefined;
    return {
      columns: [
        { header: "Date", key: "date", width: 12 },
        { header: "Direction", key: "direction" },
        { header: "Avg Speed (kn)", key: "avg_speed" },
        { header: "Economy (kWh/km)", key: "energy_economy_kwh_per_km" },
      ],
      rows: data.segments as unknown as Record<string, unknown>[],
      sheetName: "Speed vs Economy",
    };
  }, [data]);

  const weatherExport = useMemo((): ChartExportData | undefined => {
    if (!data) return undefined;
    return {
      columns: [
        { header: "Date", key: "date", width: 12 },
        { header: "Direction", key: "direction" },
        { header: "Wind Speed (kn)", key: "wind_speed_kn" },
        { header: "Economy (kWh/km)", key: "energy_economy_kwh_per_km" },
      ],
      rows: data.segments as unknown as Record<string, unknown>[],
      sheetName: "Wind vs Economy",
    };
  }, [data]);

  // Charging data (commented out — not useful yet)
  // const { sessions: chargingSessions, loading: loadingChargingSessions } =
  //   useChargingSessions();
  // const { dates: chargingDates } = useChargingDates();
  // const { data: chargingTelemetry, loading: loadingChargingTelemetry } =
  //   useMultiChargingTelemetry(chargingDates);
  // const chargingDateColorMap = useMemo(
  //   () => buildDateColorMap(chargingDates),
  //   [chargingDates],
  // );

  return (
    <div className="container mx-auto px-4 py-6 space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Multi-Day Comparison</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Compare performance metrics across multiple processed dates
        </p>
      </div>

      <StepIndicator
        steps={[
          { label: "Pick 2+ dates", completed: hasEnoughDates, active: !hasEnoughDates },
          { label: "Compare metrics", completed: false, active: hasEnoughDates },
        ]}
      />

      {/* Date selector */}
      {loadingDates ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <CalendarGrid
          availableDates={availableDates}
          disabledDates={idleDates}
          disabledTooltip="Non-operating day — no trips to compare"
          value={selectedDates}
          onChange={setSelectedDates}
          mode="multi"
        />
      )}

      <CalloutBanner
        visible={selectedDates.length === 1}
        message="Select at least one more date"
        description="Pick 2 or more dates to enable the comparison charts below."
      />

      {/* Loading state */}
      {hasEnoughDates && loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-80" />
          ))}
        </div>
      )}

      {/* Charts */}
      {hasEnoughDates && data && !loading && (
        <div className="space-y-6">
          {/* Row 1: Radar */}
          <ChartCard
            title="Energy Economy Radar"
            filename="energy-economy-radar"
            exportData={radarExport}
          >
            <RadarEconomyChart summaries={data.daily_summaries} />
          </ChartCard>

          {/* Row 2: Energy Distribution — Downstream & Upstream */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ChartCard
              title="Energy Distribution Downstream"
              filename="energy-distribution-downstream"
              exportData={motionExport}
            >
              <EnergyDistributionChart
                motionData={data.motion_state_energy}
                direction="downstream"
              />
            </ChartCard>
            <ChartCard
              title="Energy Distribution Upstream"
              filename="energy-distribution-upstream"
              exportData={motionExport}
            >
              <EnergyDistributionChart
                motionData={data.motion_state_energy}
                direction="upstream"
              />
            </ChartCard>
          </div>

          {/* Row 3: KPI Table */}
          <ChartCard
            title="Daily KPI Summary"
            filename="daily-kpi-summary"
            exportData={kpiExport}
          >
            <DailyKPITable
              summaries={data.daily_summaries}
              weatherSummaries={data.weather_summaries}
            />
          </ChartCard>

          {/* Row 3: SOC Calendar Trend */}
          <ChartCard
            title="Battery SOC Consumption Trend"
            filename="soc-consumption-trend"
            exportData={socExport}
          >
            <SOCConsumptionOverlay segments={data.segments} />
          </ChartCard>

          {/* Row 4: Motion State — hidden for now
          <ChartCard
            title="Motion State: Energy vs Time Distribution"
            filename="motion-state-distribution"
            exportData={motionExport}
          >
            <MotionStateBarChart motionData={data.motion_state_energy} />
          </ChartCard>
          */}

          {/* Row 5: Speed Scatter + Weather Scatter */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ChartCard
              title="Speed vs Energy Economy"
              filename="speed-vs-economy"
              exportData={speedExport}
            >
              <SpeedEconomyScatter
                segments={data.segments}
                dateColorMap={{}}
              />
            </ChartCard>

            <ChartCard
              title="Wind vs Energy Economy"
              filename="wind-vs-economy"
              exportData={weatherExport}
            >
              <WeatherCorrelationScatter segments={data.segments} />
            </ChartCard>
          </div>
        </div>
      )}

      {/* Charging Analysis — commented out (not useful yet)
      {!loadingChargingSessions && chargingSessions.length > 0 && (
        <div className="space-y-6 border-t border-border pt-6">
          <div>
            <h3 className="text-xl font-semibold tracking-tight">
              Charging Analysis
            </h3>
            <p className="text-sm text-muted-foreground mt-1">
              Battery health, energy balance, and charging power across all
              recorded charging sessions
            </p>
          </div>

          <ChartCard title="Battery State of Health Trend" filename="soh-trend">
            <SoHTrendChart sessions={chargingSessions} />
          </ChartCard>

          <ChartCard
            title="Energy Balance: Charged vs Consumed"
            filename="energy-balance"
          >
            <EnergyBalanceBarChart
              sessions={chargingSessions}
              dailySummaries={data?.daily_summaries ?? []}
            />
          </ChartCard>

          {loadingChargingTelemetry ? (
            <Skeleton className="h-[360px] w-full" />
          ) : (
            <ChartCard
              title="Charging Power Overlay"
              filename="charging-power-overlay"
            >
              <ChargingPowerOverlay
                telemetryByDate={chargingTelemetry}
                dateColorMap={chargingDateColorMap}
              />
            </ChartCard>
          )}
        </div>
      )}
      */}
    </div>
  );
}
