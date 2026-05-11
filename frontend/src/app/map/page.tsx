"use client";

import dynamic from "next/dynamic";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CalendarGrid } from "@/components/CalendarGrid";
import { StepIndicator } from "@/components/StepIndicator";
import { CalloutBanner } from "@/components/CalloutBanner";
import { Skeleton } from "@/components/ui/skeleton";
import { useDates, useSegments, useStations, useWeather } from "@/lib/hooks";
import { getSegmentTelemetry, getStationRidershipSummary, fetchBatched, type TelemetryRow, type Segment, type StationRidershipSummary } from "@/lib/api";
import { WeatherChart } from "@/components/charts/WeatherChart";
import { TimeSlider } from "@/components/map/TimeSlider";
import { FloatingContainer } from "@/components/map/FloatingContainer";
import { PowerChart } from "@/components/charts/PowerChart";
import { SOCChart } from "@/components/charts/SOCChart";
import { SpeedChart } from "@/components/charts/SpeedChart";
import { FullRideChart } from "@/components/charts/FullRideChart";
import { EconomyChart } from "@/components/charts/EconomyChart";
import { SpeedPowerChart } from "@/components/charts/SpeedPowerChart";
import { ModeAnalysisChart } from "@/components/charts/ModeAnalysisChart";
import { ChartWithCursor, type ChartWithCursorExportData } from "@/components/charts/ChartWithCursor";
import { buildModeAnalysisData, MODE_LABELS, classifyMotionMode } from "@/lib/mode-analysis";
import { EmptyState } from "@/components/EmptyState";
import { useDateFilter } from "@/lib/DateContext";

const FerryMap = dynamic(() => import("@/components/map/FerryMap"), {
  ssr: false,
  loading: () => <Skeleton className="h-[500px] w-full rounded-lg" />,
});

type ViewMode = "single" | "fullride";

interface SegmentTelemetry {
  segment: Segment;
  telemetry: TelemetryRow[];
}

function formatTime(timestamp: string): string {
  return new Date(timestamp).toLocaleTimeString("en-PH", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function useIsMobile(breakpoint = 640) {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < breakpoint);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, [breakpoint]);
  return isMobile;
}

export default function MapPage() {
  const isMobile = useIsMobile();
  const { dates: availableDates, loading: datesLoading } = useDates();
  const stations = useStations();
  const { dateFilter, setDateFilter } = useDateFilter();
  const { segments } = useSegments(dateFilter || undefined);

  const { weather } = useWeather(dateFilter || undefined);

  const [viewMode, setViewMode] = useState<ViewMode>("single");
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryRow[]>([]);
  const [loading, setLoading] = useState(false);

  // Full ride data
  const [fullRideData, setFullRideData] = useState<SegmentTelemetry[]>([]);
  const [fullRideLoading, setFullRideLoading] = useState(false);
  const [fullRideProgress, setFullRideProgress] = useState("");

  // Playback state
  const [currentIndex, setCurrentIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const animFrameRef = useRef<number | null>(null);
  const lastTickRef = useRef<number>(0);
  const currentIndexRef = useRef(0);
  const playingRef = useRef(false);

  // Pause playback when browser tab is hidden, nav link clicked, or component unmounts
  useEffect(() => {
    const stopPlayback = () => {
      if (!playingRef.current) return;
      playingRef.current = false;
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      setPlaying(false);
    };

    const handleVisibility = () => {
      if (document.hidden) stopPlayback();
    };

    // Capture-phase: fires before React/Next.js processes the click,
    // immediately freeing the main thread for navigation.
    const handleNavClick = (e: MouseEvent) => {
      if (!playingRef.current) return;
      const anchor = (e.target as HTMLElement).closest("a[href]");
      if (anchor) stopPlayback();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    document.addEventListener("click", handleNavClick, true);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      document.removeEventListener("click", handleNavClick, true);
      stopPlayback();
    };
  }, []);

  // PiP (Picture-in-Picture) state
  const [mapPip, setMapPip] = useState(false);

  // Ridership heatmap
  const [showRidership, setShowRidership] = useState(true);
  const [stationRidership, setStationRidership] = useState<StationRidershipSummary[]>([]);
  useEffect(() => {
    getStationRidershipSummary()
      .then(setStationRidership)
      .catch(() => {});
  }, []);

  // Fetch telemetry when segment is selected (single trip mode)
  useEffect(() => {
    if (viewMode !== "single" || !selectedSegmentId) {
      if (viewMode === "single") {
        setTelemetry([]);
        setCurrentIndex(0); currentIndexRef.current = 0;
        setPlaying(false); playingRef.current = false;
      }
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setPlaying(false); playingRef.current = false;
    setCurrentIndex(0); currentIndexRef.current = 0;
    getSegmentTelemetry(selectedSegmentId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setTelemetry(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setTelemetry([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [selectedSegmentId, viewMode]);

  // Fetch all segment telemetries for full ride mode
  useEffect(() => {
    if (viewMode !== "fullride" || segments.length === 0) return;

    const controller = new AbortController();
    setFullRideLoading(true);
    setFullRideProgress(`Loading telemetry (0/${segments.length})...`);
    setPlaying(false); playingRef.current = false;
    setCurrentIndex(0); currentIndexRef.current = 0;

    fetchBatched(
      segments.map((seg) => () =>
        getSegmentTelemetry(seg.segment_id, controller.signal)
          .then((telem) => ({ segment: seg, telemetry: telem } as SegmentTelemetry))
      ),
      3,
      (done, total) => {
        if (!controller.signal.aborted) setFullRideProgress(`Loading telemetry (${done}/${total})...`);
      },
    )
      .then((data) => {
        if (!controller.signal.aborted) {
          setFullRideData(data.filter((d) => d.telemetry.length > 0));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFullRideData([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) { setFullRideLoading(false); setFullRideProgress(""); }
      });

    return () => controller.abort();
  }, [viewMode, segments]);

  // Combined telemetry for full ride slider/map
  const fullRideTelemetry = useMemo(() => {
    if (viewMode !== "fullride") return [];
    const combined: TelemetryRow[] = [];
    for (const { telemetry: telem } of fullRideData) {
      combined.push(...telem);
    }
    combined.sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    return combined;
  }, [fullRideData, viewMode]);

  // Active telemetry for the slider/map (depends on view mode)
  const activeTelemetry = viewMode === "single" ? telemetry : fullRideTelemetry;

  // Build directions[] parallel array for FerryMap
  const directions = useMemo(() => {
    if (viewMode === "single") {
      const dir = segments.find((s) => s.segment_id === selectedSegmentId)?.direction ?? "downstream";
      return activeTelemetry.map(() => dir);
    }
    const tsToDir = new Map<string, string>();
    for (const { segment, telemetry: telem } of fullRideData) {
      for (const row of telem) {
        tsToDir.set(row.timestamp, segment.direction);
      }
    }
    return activeTelemetry.map((row) => tsToDir.get(row.timestamp) ?? "downstream");
  }, [viewMode, activeTelemetry, segments, selectedSegmentId, fullRideData]);

  // Motion modes for map trail coloring (fullride only)
  const motionModes = useMemo(() => {
    if (viewMode !== "fullride" || fullRideTelemetry.length === 0) return undefined;
    return fullRideTelemetry.map((row, i) =>
      classifyMotionMode(row, directions[i] ?? "downstream")
    );
  }, [viewMode, fullRideTelemetry, directions]);

  // Animation loop — time-accumulator approach to cap re-renders at ~60fps.
  // At high speeds, multiple steps are advanced per frame instead of
  // rendering more frames per second (which overwhelms Recharts).
  const accumulatorRef = useRef(0);
  const telemetryLenRef = useRef(0);
  telemetryLenRef.current = activeTelemetry.length;

  useEffect(() => {
    if (!playing) {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      return;
    }

    accumulatorRef.current = 0;
    lastTickRef.current = 0;

    const tick = (now: number) => {
      // Guard: if playback was stopped externally, bail out
      if (!playingRef.current) return;

      if (lastTickRef.current === 0) {
        lastTickRef.current = now;
        animFrameRef.current = requestAnimationFrame(tick);
        return;
      }

      const elapsed = now - lastTickRef.current;
      lastTickRef.current = now;

      // Accumulate scaled time; each "step" costs 50ms of base time
      accumulatorRef.current += elapsed * speed;
      const steps = Math.floor(accumulatorRef.current / 50);

      if (steps > 0) {
        accumulatorRef.current -= steps * 50;

        const maxIdx = telemetryLenRef.current - 1;
        if (maxIdx < 0) return;
        const next = Math.min(currentIndexRef.current + steps, maxIdx);

        // Eagerly update ref so the next frame reads the right position
        currentIndexRef.current = next;
        setCurrentIndex(next);

        if (next >= maxIdx) {
          playingRef.current = false;
          setPlaying(false);
          return;
        }
      }

      animFrameRef.current = requestAnimationFrame(tick);
    };

    animFrameRef.current = requestAnimationFrame(tick);

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [playing, speed]);

  // Wrapper to keep refs in sync with state
  const setIndex = useCallback((v: number) => {
    currentIndexRef.current = v;
    setCurrentIndex(v);
  }, []);

  const setPlayingWrapped = useCallback((v: boolean) => {
    playingRef.current = v;
    setPlaying(v);
  }, []);

  const togglePlay = useCallback(() => {
    if (currentIndex >= activeTelemetry.length - 1) {
      setIndex(0);
    }
    setPlayingWrapped(!playing);
  }, [currentIndex, activeTelemetry.length, playing, setIndex, setPlayingWrapped]);

  const handleSliderChange = useCallback((index: number) => {
    // Ignore slider callbacks during playback — they're just echoing
    // the programmatic value change and would create a feedback loop
    if (playingRef.current) return;
    setIndex(index);
  }, [setIndex]);

  const handleChartClick = useCallback((index: number) => {
    setIndex(index);
    setPlaying(false); playingRef.current = false;
  }, [setIndex]);



  const handleFullRideChartClick = useCallback(
    (timestamp: number) => {
      if (fullRideTelemetry.length === 0) return;
      let lo = 0;
      let hi = fullRideTelemetry.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (new Date(fullRideTelemetry[mid].timestamp).getTime() < timestamp) lo = mid + 1;
        else hi = mid;
      }
      setIndex(lo);
      setPlaying(false); playingRef.current = false;
    },
    [fullRideTelemetry, setIndex]
  );

  const selectedSegment = segments.find((s) => s.segment_id === selectedSegmentId);

  const singleName = selectedSegment
    ? `${selectedSegment.departure_station}-to-${selectedSegment.arrival_station}`.replace(/\s+/g, "_")
    : "trip";
  const currentPoint = activeTelemetry[currentIndex];
  const isLoading = viewMode === "single" ? loading : fullRideLoading;

  // Compute cursor position as a 0-1 fraction for SpeedPowerChart's CSS overlay
  const speedPowerCursorPercent = useMemo(() => {
    if (viewMode !== "fullride" || fullRideData.length === 0 || !currentPoint) return undefined;
    const curTs = new Date(currentPoint.timestamp).getTime();

    let cumulativeMin = 0;
    let cursorMin: number | undefined;
    let nonEmptyIdx = 0;

    for (let segIdx = 0; segIdx < fullRideData.length; segIdx++) {
      const { telemetry: telem } = fullRideData[segIdx];
      if (telem.length === 0) continue;

      const sorted = [...telem].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      );
      const segT0 = new Date(sorted[0].timestamp).getTime();
      const segT1 = new Date(sorted[sorted.length - 1].timestamp).getTime();
      const segDur = (segT1 - segT0) / 60000;

      if (nonEmptyIdx > 0) cumulativeMin += 1; // 1-min gap between segments

      if (cursorMin === undefined && curTs >= segT0 && curTs <= segT1) {
        cursorMin = cumulativeMin + (curTs - segT0) / 60000;
      }

      cumulativeMin += segDur;
      nonEmptyIdx++;
    }

    if (cursorMin === undefined || cumulativeMin <= 0) return undefined;
    return cursorMin / cumulativeMin;
  }, [viewMode, fullRideData, currentPoint]);

  // Export data for single-trip charts
  const singlePowerExport = useMemo((): ChartWithCursorExportData | undefined => {
    if (telemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "Combined Power (kW)", key: "motor_power_combined" },
        { header: "Port Power (kW)", key: "port_motor_power" },
        { header: "Stbd Power (kW)", key: "stbd_motor_power" },
      ],
      rows: telemetry as unknown as Record<string, unknown>[],
      sheetName: "Motor Power",
      chartSpec: {
        type: "line" as const,
        title: "Motor Power vs Time",
        categories_key: "timestamp",
        series: [
          { key: "motor_power_combined", label: "Combined (kW)", color: "F97316" },
          { key: "port_motor_power", label: "Port (kW)", color: "3B82F6" },
          { key: "stbd_motor_power", label: "Stbd (kW)", color: "22C55E" },
        ],
        y_axis_title: "Power (kW)",
      },
    };
  }, [telemetry]);

  const singleSpeedExport = useMemo((): ChartWithCursorExportData | undefined => {
    if (telemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "Speed (kn)", key: "speed_over_ground" },
      ],
      rows: telemetry as unknown as Record<string, unknown>[],
      sheetName: "Speed",
      chartSpec: {
        type: "line" as const,
        title: "Speed vs Time",
        categories_key: "timestamp",
        series: [
          { key: "speed_over_ground", label: "Speed (kn)", color: "3B82F6" },
        ],
        y_axis_title: "Speed (kn)",
      },
    };
  }, [telemetry]);

  const singleSocExport = useMemo((): ChartWithCursorExportData | undefined => {
    if (telemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "SOC (%)", key: "soc_percent" },
      ],
      rows: telemetry as unknown as Record<string, unknown>[],
      sheetName: "Battery SOC",
      chartSpec: {
        type: "line" as const,
        title: "Battery SOC vs Time",
        categories_key: "timestamp",
        series: [
          { key: "soc_percent", label: "SOC (%)", color: "22C55E" },
        ],
        y_axis_title: "SOC (%)",
      },
    };
  }, [telemetry]);

  // Export data for full ride speed/power chart
  const fullRideSpeedPowerExport = useMemo((): ChartWithCursorExportData | undefined => {
    if (fullRideTelemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "Speed (kn)", key: "speed_over_ground" },
        { header: "Motor Power (kW)", key: "motor_power_combined" },
      ],
      rows: fullRideTelemetry as unknown as Record<string, unknown>[],
      sheetName: "Speed & Power",
      chartSpec: {
        type: "line" as const,
        title: "Speed and Power over Time",
        categories_key: "timestamp",
        series: [
          { key: "speed_over_ground", label: "Speed (kn)", color: "EF4444" },
          { key: "motor_power_combined", label: "Power (kW)", color: "3B82F6" },
        ],
        y_axis_title: "kn / kW",
      },
    };
  }, [fullRideTelemetry]);

  // Export data for full ride SOC chart
  const fullRideSocExport = useMemo((): ChartWithCursorExportData | undefined => {
    if (fullRideTelemetry.length === 0) return undefined;
    return {
      columns: [
        { header: "Timestamp", key: "timestamp", width: 22 },
        { header: "SOC (%)", key: "soc_percent" },
      ],
      rows: fullRideTelemetry as unknown as Record<string, unknown>[],
      sheetName: "Battery SOC",
      chartSpec: {
        type: "line" as const,
        title: "Full Ride — Battery SOC",
        categories_key: "timestamp",
        series: [
          { key: "soc_percent", label: "SOC (%)", color: "22C55E" },
        ],
        y_axis_title: "SOC (%)",
      },
    };
  }, [fullRideTelemetry]);

  const economyExport = useMemo((): ChartWithCursorExportData | undefined => {
    if (segments.length === 0) return undefined;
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
  }, [segments]);

  const modeAnalysisExport = useMemo((): ChartWithCursorExportData | undefined => {
    if (fullRideData.length === 0) return undefined;
    const { chartData } = buildModeAnalysisData(fullRideData);
    if (chartData.length === 0) return undefined;
    return {
      columns: [
        { header: "Mode", key: "mode", width: 16 },
        { header: "Cumulative Min", key: "min" },
        { header: "Speed (kn)", key: "speed" },
        { header: "Power (kW)", key: "power" },
        { header: "Original Timestamp", key: "originalTs", width: 22 },
      ],
      rows: chartData as unknown as Record<string, unknown>[],
      sheetName: "Mode Analysis",
      chartSpec: {
        type: "line" as const,
        title: "Mode Analysis (Speed & Power vs Time)",
        categories_key: "min",
        series: [
          { key: "speed", label: "Speed (kn)", color: "3B82F6" },
          { key: "power", label: "Power (kW)", color: "F97316" },
        ],
        y_axis_title: "kn / kW",
        x_axis_title: "Cumulative Min",
      },
    };
  }, [fullRideData]);

  // -- Shared map + slider block (rendered in either inline or floating) --
  const mapHeight = mapPip ? 280 : isMobile ? 300 : 500;

  const mapBlock = (
    <>
      <div className="overflow-hidden rounded-t-lg">
        {isLoading ? (
          <Skeleton style={{ height: mapHeight }} className="w-full" />
        ) : (
          <FerryMap
            key={mapPip ? "pip" : "inline"}
            stations={stations}
            telemetry={activeTelemetry}
            currentIndex={currentIndex}
            directions={directions}
            height={mapHeight}
            stationRidership={showRidership ? stationRidership : undefined}
            motionModes={motionModes}
          />
        )}
      </div>
      {/* Compact slider inside the floating container */}
      <div className="px-3 py-2 bg-zinc-900 border-t border-zinc-800">
        <TimeSlider
          length={activeTelemetry.length}
          currentIndex={currentIndex}
          onChange={handleSliderChange}
          playing={playing}
          onTogglePlay={togglePlay}
          speed={speed}
          onSpeedChange={setSpeed}
          timeLabel={currentPoint ? formatTime(currentPoint.timestamp) : "--:--:--"}
          startLabel={activeTelemetry.length > 0 ? formatTime(activeTelemetry[0].timestamp) : ""}
          endLabel={
            activeTelemetry.length > 0
              ? formatTime(activeTelemetry[activeTelemetry.length - 1].timestamp)
              : ""
          }
        />
      </div>
    </>
  );

  const pipStatsLine = currentPoint ? (
    <span>
      {currentPoint.speed_over_ground.toFixed(1)}kn &middot;{" "}
      {currentPoint.motor_power_combined.toFixed(0)}kW &middot;{" "}
      {currentPoint.heading.toFixed(0)}&deg; &middot;{" "}
      {currentPoint.soc_percent.toFixed(0)}%
    </span>
  ) : null;

  const hasDate = !!dateFilter;
  const hasSegments = segments.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Trip Playback</h2>
          <p className="text-muted-foreground">
            {hasDate
              ? hasSegments
                ? "Animate ferry movement and correlate with energy data"
                : "No trip data for this date"
              : "Select a date to begin"}
          </p>
        </div>
        <div className="flex items-center gap-3">
        {/* Ridership heatmap toggle */}
        {stationRidership.length > 0 && (
          <button
            onClick={() => setShowRidership((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium transition-colors ${
              showRidership
                ? "bg-rose-500/20 text-rose-400 ring-1 ring-rose-500/40"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
            title="Toggle ridership heatmap"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" opacity="0.3" />
              <circle cx="12" cy="12" r="6" opacity="0.5" />
              <circle cx="12" cy="12" r="2" />
            </svg>
            Ridership
          </button>
        )}
        {/* View mode toggle — only show when we have data */}
        {hasDate && hasSegments && (
        <div className="flex items-center gap-1 bg-muted rounded-lg p-1">
          <button
            onClick={() => { setViewMode("single"); setPlaying(false); playingRef.current = false; setCurrentIndex(0); currentIndexRef.current = 0; }}
            className={`px-3 py-1.5 rounded text-sm font-medium transition-colors ${
              viewMode === "single"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Single Trip
          </button>
          <button
            onClick={() => { setViewMode("fullride"); setPlaying(false); playingRef.current = false; setCurrentIndex(0); currentIndexRef.current = 0; }}
            className={`px-3 py-1.5 rounded text-sm font-medium transition-colors ${
              viewMode === "fullride"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Full Ride
          </button>
        </div>
        )}
        </div>
      </div>

      <StepIndicator
        steps={[
          { label: "Pick a date", completed: hasDate, active: !hasDate },
          { label: "Pick a segment", completed: !!selectedSegmentId || viewMode === "fullride", active: hasDate && hasSegments && !selectedSegmentId && viewMode === "single" },
          { label: "Explore", completed: false, active: !!selectedSegmentId || viewMode === "fullride" },
        ]}
      />

      <CalendarGrid
        availableDates={availableDates}
        value={dateFilter}
        onChange={(v) => {
          setDateFilter(v);
          setSelectedSegmentId(null);
          setTelemetry([]);
          setFullRideData([]);
          setCurrentIndex(0); currentIndexRef.current = 0;
          setPlaying(false); playingRef.current = false;
        }}
        mode="single"
        defaultCollapsed={!!dateFilter}
        loading={datesLoading}
      />

      <CalloutBanner
        visible={!!dateFilter && hasSegments && !selectedSegmentId && viewMode === "single"}
        message="Now select a trip segment from the sidebar"
        description="Click on a trip in the sidebar to view its route, charts, and telemetry data."
      />

      {/* Date selected but no data */}
      {hasDate && !hasSegments && (
        <Card>
          <CardContent className="py-12">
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

      {hasDate && hasSegments && (<>
      {/* Floating map (PiP mode) */}
      {mapPip && (
        <FloatingContainer
          floating
          onRestore={() => setMapPip(false)}
          statsLine={pipStatsLine}
        >
          {mapBlock}
        </FloatingContainer>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        {/* Map + controls: 3 columns */}
        <div className="lg:col-span-3 space-y-3">
          {/* Inline map (or placeholder when floating) */}
          {mapPip ? (
            <Card>
              <CardContent className="p-6 flex flex-col items-center justify-center gap-3 text-center"
                style={{ minHeight: 200 }}
              >
                <p className="text-sm text-muted-foreground">
                  Map is floating. Scroll through charts while watching the map.
                </p>
                <button
                  onClick={() => setMapPip(false)}
                  className="px-4 py-2 rounded bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
                >
                  Restore Map
                </button>
              </CardContent>
            </Card>
          ) : (
            <>
              <Card>
                <CardContent className="p-0 overflow-hidden rounded-lg relative">
                  {isLoading ? (
                    <Skeleton style={{ height: isMobile ? 300 : 500 }} className="w-full" />
                  ) : (
                    <FerryMap
                      key="inline"
                      stations={stations}
                      telemetry={activeTelemetry}
                      currentIndex={currentIndex}
                      directions={directions}
                      stationRidership={showRidership ? stationRidership : undefined}
                      motionModes={motionModes}
                    />
                  )}
                  {/* Pop-out button */}
                  {activeTelemetry.length > 0 && (
                    <button
                      onClick={() => setMapPip(true)}
                      className="absolute top-2 right-2 z-[1000] p-1.5 rounded bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-white transition-colors shadow-lg"
                      title="Pop out map (picture-in-picture)"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect x="1" y="1" width="14" height="10" rx="1" />
                        <rect x="8" y="6" width="7" height="5" rx="0.5" fill="currentColor" opacity="0.3" />
                        <path d="M9 8h4M11 6.5v3" />
                      </svg>
                    </button>
                  )}
                </CardContent>
              </Card>

              {/* Time slider + controls (inline) */}
              <Card>
                <CardContent className="py-3 px-4">
                  <div className="flex items-center gap-3 mb-2 flex-wrap">
                    {/* Trail legend */}
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-muted-foreground">Trail:</span>
                      <span className="flex items-center gap-1">
                        <span className="inline-block w-4 h-1 rounded bg-green-500" /> Downstream
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="inline-block w-4 h-1 rounded bg-yellow-500" /> Upstream
                      </span>
                    </div>
                    {/* Ridership heatmap legend */}
                    {showRidership && stationRidership.length > 0 && (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-muted-foreground">Ridership:</span>
                        <span className="flex items-center gap-1">
                          <span className="inline-block w-3 h-3 rounded-full bg-blue-500 opacity-50" /> Low
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="inline-block w-3 h-3 rounded-full bg-red-500 opacity-50" /> High
                        </span>
                      </div>
                    )}

                    {/* Live stats */}
                    {currentPoint && (
                      <div className="flex items-center gap-2 sm:gap-3 text-xs sm:ml-auto flex-wrap">
                        <span>
                          <span className="text-muted-foreground">Speed:</span>{" "}
                          <span className="font-mono font-bold">
                            {currentPoint.speed_over_ground.toFixed(1)} kn
                          </span>
                        </span>
                        <span>
                          <span className="text-muted-foreground">Power:</span>{" "}
                          <span className="font-mono font-bold">
                            {currentPoint.motor_power_combined.toFixed(1)} kW
                          </span>
                        </span>
                        <span>
                          <span className="text-muted-foreground">Heading:</span>{" "}
                          <span className="font-mono font-bold">
                            {currentPoint.heading.toFixed(0)}&deg;
                          </span>
                        </span>
                        <span>
                          <span className="text-muted-foreground">SOC:</span>{" "}
                          <span className="font-mono font-bold">
                            {currentPoint.soc_percent.toFixed(1)}%
                          </span>
                        </span>
                      </div>
                    )}
                  </div>
                  <TimeSlider
                    length={activeTelemetry.length}
                    currentIndex={currentIndex}
                    onChange={handleSliderChange}
                    playing={playing}
                    onTogglePlay={togglePlay}
                    speed={speed}
                    onSpeedChange={setSpeed}
                    timeLabel={currentPoint ? formatTime(currentPoint.timestamp) : "--:--:--"}
                    startLabel={activeTelemetry.length > 0 ? formatTime(activeTelemetry[0].timestamp) : ""}
                    endLabel={
                      activeTelemetry.length > 0
                        ? formatTime(activeTelemetry[activeTelemetry.length - 1].timestamp)
                        : ""
                    }
                  />
                </CardContent>
              </Card>
            </>
          )}

          {/* Empty state — single trip mode, no selection */}
          {viewMode === "single" && !selectedSegmentId && segments.length > 0 && !loading && (
            <Card>
              <CardContent className="py-8">
                <EmptyState
                  message="Select a trip from the sidebar"
                  description="Click on a trip segment to view its route, charts, and telemetry data."
                />
              </CardContent>
            </Card>
          )}

          {/* Charts — single trip mode */}
          {viewMode === "single" && telemetry.length > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              <Card>
                <CardHeader className="py-2 px-4">
                  <CardTitle className="text-sm">Motor Power</CardTitle>
                </CardHeader>
                <CardContent className="pb-2 px-2">
                  <ChartWithCursor currentIndex={currentIndex} dataLength={telemetry.length} chartHeight={300} downloadName={`${singleName}_power`} exportData={singlePowerExport}>
                    <PowerChart data={telemetry} onTimeClick={handleChartClick} />
                  </ChartWithCursor>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="py-2 px-4">
                  <CardTitle className="text-sm">Speed</CardTitle>
                </CardHeader>
                <CardContent className="pb-2 px-2">
                  <ChartWithCursor currentIndex={currentIndex} dataLength={telemetry.length} chartHeight={300} downloadName={`${singleName}_speed`} exportData={singleSpeedExport}>
                    <SpeedChart data={telemetry} onTimeClick={handleChartClick} />
                  </ChartWithCursor>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="py-2 px-4">
                  <CardTitle className="text-sm">Battery SOC</CardTitle>
                </CardHeader>
                <CardContent className="pb-2 px-2">
                  <ChartWithCursor currentIndex={currentIndex} dataLength={telemetry.length} chartHeight={300} downloadName={`${singleName}_soc`} exportData={singleSocExport}>
                    <SOCChart data={telemetry} onTimeClick={handleChartClick} />
                  </ChartWithCursor>
                </CardContent>
              </Card>
              {/* Weather for single trip */}
              {weather && selectedSegment && (
                <Card>
                  <CardHeader className="py-2 px-4">
                    <CardTitle className="text-sm">
                      Weather
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        <span className="inline-block w-3 h-0.5 bg-amber-500 mr-1 align-middle" /> Temp (°C)
                        <span className="inline-block w-3 h-0.5 bg-violet-500 mx-1 ml-3 align-middle" /> Wind (kn)
                      </span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="pb-2 px-2">
                    <ChartWithCursor currentIndex={0} dataLength={0} chartHeight={280} downloadName={`${singleName}_weather`}>
                      <WeatherChart
                        weather={weather}
                        segmentData={[{ segment: selectedSegment, telemetry }]}
                      />
                    </ChartWithCursor>
                  </CardContent>
                </Card>
              )}
              {selectedSegment && (
                <Card>
                  <CardHeader className="py-2 px-4">
                    <CardTitle className="text-sm">
                      Energy Economy
                      <span className="ml-2 text-xs font-normal font-mono">
                        {selectedSegment.energy_economy_kwh_per_km?.toFixed(2) ?? "-"} kWh/km
                      </span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="pb-2 px-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-center text-sm">
                      <div className="bg-muted/50 rounded p-2">
                        <p className="text-muted-foreground text-xs">Motor Energy</p>
                        <p className="font-bold font-mono">{selectedSegment.motor_energy_kwh?.toFixed(2) ?? "-"} kWh</p>
                      </div>
                      <div className="bg-muted/50 rounded p-2">
                        <p className="text-muted-foreground text-xs">SOC Energy</p>
                        <p className="font-bold font-mono">{selectedSegment.soc_energy_kwh?.toFixed(2) ?? "-"} kWh</p>
                      </div>
                      <div className="bg-muted/50 rounded p-2">
                        <p className="text-muted-foreground text-xs">HV Battery</p>
                        <p className="font-bold font-mono">{selectedSegment.hv_battery_energy_kwh?.toFixed(2) ?? "-"} kWh</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          )}

          {/* Loading skeleton for full ride data */}
          {viewMode === "fullride" && fullRideLoading && (
            <div className="space-y-3">
              <div className="relative">
                <Skeleton className="h-[300px] w-full rounded-lg" />
                <div className="absolute inset-0 flex items-center justify-center">
                  <p className="text-sm text-muted-foreground animate-pulse">{fullRideProgress || "Loading..."}</p>
                </div>
              </div>
              {Array.from({ length: 2 }).map((_, i) => (
                <Skeleton key={i} className="h-[300px] w-full rounded-lg" />
              ))}
            </div>
          )}

          {/* Charts — full ride mode */}
          {viewMode === "fullride" && fullRideData.length > 0 && (
            <div className="space-y-3">
              <Card>
                <CardHeader className="py-2 px-4">
                  <CardTitle className="text-sm">
                    Speed and Power over Time
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      <span className="inline-block w-3 h-0.5 bg-red-500 mr-1 align-middle" /> Speed (KN)
                      <span className="inline-block w-3 h-0.5 bg-blue-500 mx-1 ml-3 align-middle" /> Power (KW)
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="pb-2 px-2">
                  <ChartWithCursor currentIndex={currentIndex} dataLength={fullRideTelemetry.length} chartHeight={320} downloadName="full_ride_speed_power" cursorPercent={speedPowerCursorPercent} exportData={fullRideSpeedPowerExport}>
                    <SpeedPowerChart segmentData={fullRideData} onTimeClick={handleFullRideChartClick} />
                  </ChartWithCursor>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="py-2 px-4">
                  <CardTitle className="text-sm">
                    Mode Analysis — Speed and Power
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      <span className="inline-block w-3 h-0.5 bg-red-500 mr-1 align-middle" /> Speed (KN)
                      <span className="inline-block w-3 h-0.5 bg-blue-500 mx-1 ml-3 align-middle" /> Power (KW)
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="pb-2 px-2">
                  <ChartWithCursor currentIndex={0} dataLength={0} chartHeight={320} downloadName="full_ride_mode_analysis" exportData={modeAnalysisExport}>
                    <ModeAnalysisChart segmentData={fullRideData} onTimeClick={handleFullRideChartClick} />
                  </ChartWithCursor>
                </CardContent>
              </Card>
              {/* Weather over trip timeline */}
              {weather && (
                <Card>
                  <CardHeader className="py-2 px-4">
                    <CardTitle className="text-sm">
                      Weather over Trip Timeline
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        <span className="inline-block w-3 h-0.5 bg-amber-500 mr-1 align-middle" /> Temp (°C)
                        <span className="inline-block w-3 h-0.5 bg-violet-500 mx-1 ml-3 align-middle" /> Wind (kn)
                      </span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="pb-2 px-2">
                    <ChartWithCursor currentIndex={currentIndex} dataLength={fullRideTelemetry.length} chartHeight={280} downloadName="full_ride_weather" cursorPercent={speedPowerCursorPercent}>
                      <WeatherChart weather={weather} segmentData={fullRideData} onTimeClick={handleFullRideChartClick} />
                    </ChartWithCursor>
                  </CardContent>
                </Card>
              )}
              <Card>
                <CardHeader className="py-2 px-4">
                  <CardTitle className="text-sm">
                    Full Ride — Battery SOC
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      <span className="inline-block w-3 h-0.5 bg-green-500 mr-1 align-middle" /> Downstream
                      <span className="inline-block w-3 h-0.5 bg-yellow-500 mx-1 ml-3 align-middle" /> Upstream
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="pb-2 px-2">
                  <ChartWithCursor currentIndex={currentIndex} dataLength={fullRideTelemetry.length} chartHeight={280} downloadName="full_ride_soc" exportData={fullRideSocExport}>
                    <FullRideChart segmentData={fullRideData} metric="soc" onTimeClick={handleFullRideChartClick} />
                  </ChartWithCursor>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="py-2 px-4">
                  <CardTitle className="text-sm">
                    Energy Economy by Segment
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      <span className="inline-block w-3 h-0.5 bg-green-500 mr-1 align-middle" /> Downstream
                      <span className="inline-block w-3 h-0.5 bg-yellow-500 mx-1 ml-3 align-middle" /> Upstream
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="pb-2 px-2">
                  <ChartWithCursor currentIndex={0} dataLength={0} chartHeight={300} downloadName="full_ride_economy" exportData={economyExport}>
                    <EconomyChart segments={segments} />
                  </ChartWithCursor>
                </CardContent>
              </Card>
            </div>
          )}
        </div>

        {/* Segment sidebar: 1 column */}
        <div>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">
                {viewMode === "single" ? "Trip Segments" : "All Segments"}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 max-h-[500px] overflow-y-auto">
              {segments.length === 0 ? (
                <EmptyState
                  icon={
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="10" r="3" />
                      <path d="M12 21.7C17.3 17 20 13 20 10a8 8 0 10-16 0c0 3 2.7 7 8 11.7z" />
                    </svg>
                  }
                  message={dateFilter ? "No trips found" : "Select a date to view trips"}
                  description={dateFilter ? "No trips were detected for this date." : "Use the date picker above to load trip data."}
                  actionLabel={dateFilter ? "Go to Upload" : undefined}
                  actionHref={dateFilter ? "/" : undefined}
                />
              ) : (
                segments.map((seg) => (
                  <button
                    key={seg.segment_id}
                    onClick={() => {
                      if (viewMode === "single") {
                        setSelectedSegmentId(seg.segment_id);
                      }
                    }}
                    className={`w-full text-left px-3 py-2 rounded text-sm transition-colors ${
                      viewMode === "single" && selectedSegmentId === seg.segment_id
                        ? "bg-primary text-primary-foreground"
                        : viewMode === "fullride"
                          ? "cursor-default"
                          : "hover:bg-muted"
                    }`}
                  >
                    <div className="font-medium flex items-center gap-1">
                      <span
                        className="inline-block w-2 h-2 rounded-full flex-shrink-0"
                        style={{
                          background: seg.direction === "downstream" ? "#22c55e" : "#eab308",
                        }}
                      />
                      {seg.departure_station} &rarr; {seg.arrival_station}
                    </div>
                    <div className="text-xs opacity-70">
                      {seg.direction} &middot;{" "}
                      {seg.distance_km?.toFixed(1) ?? "?"} km
                    </div>
                  </button>
                ))
              )}
            </CardContent>
          </Card>

          {/* Selected segment details (single mode) */}
          {viewMode === "single" && selectedSegment && (
            <Card className="mt-3">
              <CardHeader className="py-2 px-4">
                <CardTitle className="text-sm">
                  {selectedSegment.departure_station} &rarr;{" "}
                  {selectedSegment.arrival_station}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      selectedSegment.direction === "downstream" ? "default" : "secondary"
                    }
                  >
                    {selectedSegment.direction}
                  </Badge>
                  <span className="text-muted-foreground">
                    {selectedSegment.distance_km?.toFixed(2)} km
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-muted/50 rounded p-2">
                    <p className="text-muted-foreground">Energy</p>
                    <p className="font-bold">
                      {selectedSegment.motor_energy_kwh?.toFixed(2)} kWh
                    </p>
                  </div>
                  <div className="bg-muted/50 rounded p-2">
                    <p className="text-muted-foreground">Economy</p>
                    <p className="font-bold">
                      {selectedSegment.energy_economy_kwh_per_km?.toFixed(2)} kWh/km
                    </p>
                  </div>
                  <div className="bg-muted/50 rounded p-2">
                    <p className="text-muted-foreground">Avg Speed</p>
                    <p className="font-bold">
                      {selectedSegment.avg_speed?.toFixed(1)} kn
                    </p>
                  </div>
                  <div className="bg-muted/50 rounded p-2">
                    <p className="text-muted-foreground">SOC</p>
                    <p className="font-bold">
                      {selectedSegment.first_soc?.toFixed(0)}% &rarr;{" "}
                      {selectedSegment.last_soc?.toFixed(0)}%
                    </p>
                  </div>
                </div>
                <div className="pt-2 border-t border-border">
                  <p className="text-muted-foreground mb-1">Ferry marker:</p>
                  <div className="grid grid-cols-1 gap-1">
                    <span><span className="inline-block w-3 h-3 rounded mr-1" style={{ background: "#3b82f6" }} /> Forward</span>
                    <span><span className="inline-block w-3 h-3 rounded mr-1" style={{ background: "#f97316" }} /> Maneuvering / Reverse</span>
                    <span><span className="inline-block w-3 h-3 rounded mr-1" style={{ background: "#ef4444" }} /> Stopped</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Full ride summary */}
          {viewMode === "fullride" && fullRideData.length > 0 && (
            <Card className="mt-3">
              <CardHeader className="py-2 px-4">
                <CardTitle className="text-sm">Day Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-muted/50 rounded p-2">
                    <p className="text-muted-foreground">Trips</p>
                    <p className="font-bold">{segments.length}</p>
                  </div>
                  <div className="bg-muted/50 rounded p-2">
                    <p className="text-muted-foreground">Total Distance</p>
                    <p className="font-bold">
                      {segments.reduce((a, s) => a + (s.distance_km || 0), 0).toFixed(1)} km
                    </p>
                  </div>
                  <div className="bg-muted/50 rounded p-2">
                    <p className="text-muted-foreground">Downstream</p>
                    <p className="font-bold text-green-500">
                      {segments.filter((s) => s.direction === "downstream").length} trips
                    </p>
                  </div>
                  <div className="bg-muted/50 rounded p-2">
                    <p className="text-muted-foreground">Upstream</p>
                    <p className="font-bold text-yellow-500">
                      {segments.filter((s) => s.direction === "upstream").length} trips
                    </p>
                  </div>
                </div>
                <div className="pt-2 border-t border-border">
                  <p className="text-muted-foreground mb-1">Ferry marker:</p>
                  <div className="grid grid-cols-1 gap-1">
                    <span><span className="inline-block w-3 h-3 rounded mr-1" style={{ background: "#3b82f6" }} /> Forward</span>
                    <span><span className="inline-block w-3 h-3 rounded mr-1" style={{ background: "#f97316" }} /> Maneuvering / Reverse</span>
                    <span><span className="inline-block w-3 h-3 rounded mr-1" style={{ background: "#ef4444" }} /> Stopped</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
      </>)}
    </div>
  );
}
