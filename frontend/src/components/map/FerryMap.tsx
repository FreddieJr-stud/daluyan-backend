"use client";

import { useEffect, useMemo } from "react";
import {
  MapContainer,
  TileLayer,
  Polyline,
  CircleMarker,
  Marker,
  Popup,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Station, TelemetryRow, StationRidershipSummary } from "@/lib/api";

// Fix default marker icon issue with webpack/next
delete (L.Icon.Default.prototype as unknown as Record<string, unknown>)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

const CENTER: [number, number] = [14.58, 121.01];

const DS_COLOR = "#22c55e"; // green
const US_COLOR = "#eab308"; // yellow (upstream)
const FUTURE_COLOR = "#6b7280"; // gray

const DS_HEADING_MIN = 240;
const DS_HEADING_MAX = 320;
const US_HEADING_MIN = 60;
const US_HEADING_MAX = 160;

function isHeadingForward(heading: number, direction: string): boolean {
  if (direction === "downstream") {
    return heading >= DS_HEADING_MIN && heading <= DS_HEADING_MAX;
  }
  return heading >= US_HEADING_MIN && heading <= US_HEADING_MAX;
}

function ferryMarkerColor(speed: number, heading: number, direction: string): string {
  if (speed <= 1) return "#ef4444";       // stopped — red
  if (isHeadingForward(heading, direction)) return "#3b82f6"; // forward — blue
  return "#f97316";                        // maneuvering — orange
}

function createFerryIcon(heading: number, color: string): L.DivIcon {
  const svg = `
    <svg width="32" height="32" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"
         style="transform: rotate(${heading}deg); transform-origin: center;">
      <polygon points="16,2 26,28 16,22 6,28" fill="${color}" stroke="#fff" stroke-width="1.5" opacity="0.9"/>
    </svg>
  `;
  return L.divIcon({ html: svg, className: "", iconSize: [32, 32], iconAnchor: [16, 16] });
}

function FitBounds({ points }: { points: [number, number][] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), { padding: [30, 30] });
    }
  }, [map, points]);
  return null;
}

function PanToFerry({ position }: { position: [number, number] | null }) {
  const map = useMap();
  useEffect(() => {
    if (position && !map.getBounds().contains(position)) {
      map.panTo(position, { animate: true, duration: 0.3 });
    }
  }, [map, position]);
  return null;
}

/** Mode-to-color mapping for trail segments */
const MODE_TRAIL_COLORS: Record<string, string> = {
  forward_downstream: DS_COLOR,
  forward_upstream: US_COLOR,
  maneuvering: "#f97316",
  reversal: "#dc2626",
  neutral: "#a1a1aa",
};

function trailColor(direction: string, mode?: string): string {
  if (!mode) return direction === "downstream" ? DS_COLOR : US_COLOR;
  if (mode === "forward") return direction === "downstream" ? DS_COLOR : US_COLOR;
  return MODE_TRAIL_COLORS[mode] ?? "#a1a1aa";
}

/** A contiguous run of positions with the same direction (and optionally same mode) */
interface DirectionRun {
  positions: [number, number][];
  direction: string;
  mode?: string;
}

/** Interpolate between two hex colours (t in 0..1). */
function lerpColor(a: string, b: string, t: number): string {
  const parse = (hex: string) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  const [r1, g1, b1] = parse(a);
  const [r2, g2, b2] = parse(b);
  const c = (v1: number, v2: number) =>
    Math.round(v1 + (v2 - v1) * t)
      .toString(16)
      .padStart(2, "0");
  return `#${c(r1, r2)}${c(g1, g2)}${c(b1, b2)}`;
}

const HEAT_LOW = "#3b82f6";  // blue  — low ridership
const HEAT_HIGH = "#ef4444"; // red   — high ridership
const MIN_RADIUS = 12;
const MAX_RADIUS = 40;

interface Props {
  stations: Station[];
  telemetry: TelemetryRow[];
  currentIndex: number;
  /** Direction label per telemetry point (parallel array). Falls back to single direction. */
  directions: string[];
  /** Map height in px (default 500) */
  height?: number;
  /** Optional station ridership data for heatmap overlay */
  stationRidership?: StationRidershipSummary[];
  /** Optional motion mode per telemetry point for color-coded trail (parallel array). */
  motionModes?: string[];
}

export default function FerryMap({
  stations,
  telemetry,
  currentIndex,
  directions,
  height = 500,
  stationRidership,
  motionModes,
}: Props) {
  // Pre-compute valid points with their direction and optional mode
  const validPoints = useMemo(
    () =>
      telemetry
        .map((p, i) => ({
          pos: [p.latitude, p.longitude] as [number, number],
          dir: directions[i] ?? "downstream",
          mode: motionModes?.[i],
          idx: i,
        }))
        .filter((p) => p.pos[0] !== 0 && p.pos[1] !== 0),
    [telemetry, directions, motionModes]
  );

  // Split index: how many valid points are at or before currentIndex
  const splitIdx = useMemo(() => {
    let s = 0;
    for (let i = 0; i < validPoints.length; i++) {
      if (validPoints[i].idx <= currentIndex) s = i + 1;
      else break;
    }
    return s;
  }, [validPoints, currentIndex]);

  // Trail: split into direction (+ mode) runs for different colors
  const trailRuns = useMemo(() => {
    const runs: DirectionRun[] = [];
    const trailPoints = validPoints.slice(0, splitIdx);
    if (trailPoints.length === 0) return runs;

    const useMode = !!motionModes;
    let currentRun: DirectionRun = {
      positions: [trailPoints[0].pos],
      direction: trailPoints[0].dir,
      mode: trailPoints[0].mode,
    };

    for (let i = 1; i < trailPoints.length; i++) {
      const pt = trailPoints[i];
      const sameGroup = useMode
        ? pt.dir === currentRun.direction && pt.mode === currentRun.mode
        : pt.dir === currentRun.direction;

      if (sameGroup) {
        currentRun.positions.push(pt.pos);
      } else {
        // Bridge: add last point of old run as first of new run for continuity
        currentRun.positions.push(pt.pos);
        runs.push(currentRun);
        currentRun = { positions: [pt.pos], direction: pt.dir, mode: pt.mode };
      }
    }
    if (currentRun.positions.length > 0) runs.push(currentRun);
    return runs;
  }, [validPoints, splitIdx, motionModes]);

  // Future: single gray polyline
  const futurePositions = useMemo(
    () => validPoints.slice(Math.max(0, splitIdx - 1)).map((p) => p.pos),
    [validPoints, splitIdx]
  );

  // All points for bounds
  const allBoundsPoints = useMemo(
    () => validPoints.map((p) => p.pos),
    [validPoints]
  );

  // Current ferry state
  const currentPoint = telemetry[currentIndex];
  const currentDir = directions[currentIndex] ?? "downstream";
  const ferryPosition: [number, number] | null =
    currentPoint && currentPoint.latitude !== 0
      ? [currentPoint.latitude, currentPoint.longitude]
      : null;
  const ferryHeading = currentPoint?.heading ?? 0;
  const ferrySpeed = currentPoint?.speed_over_ground ?? 0;
  const markerColor = ferryMarkerColor(ferrySpeed, ferryHeading, currentDir);

  const ferryIcon = useMemo(
    () => createFerryIcon(ferryHeading, markerColor),
    [ferryHeading, markerColor]
  );

  // Pre-compute ridership heatmap values
  const ridershipCircles = useMemo(() => {
    if (!stationRidership || stationRidership.length === 0) return [];
    const maxVolume = Math.max(
      ...stationRidership.map((s) => s.total_loading + s.total_unloading),
      1,
    );
    return stationRidership
      .filter((s) => s.latitude != null && s.longitude != null)
      .map((s) => {
        const volume = s.total_loading + s.total_unloading;
        const t = Math.min(volume / maxVolume, 1);
        return {
          ...s,
          volume,
          radius: MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * t,
          color: lerpColor(HEAT_LOW, HEAT_HIGH, t),
        };
      });
  }, [stationRidership]);

  return (
    <MapContainer
      center={CENTER}
      zoom={13}
      style={{ height: `${height}px`, width: "100%" }}
      className="rounded-lg"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      {/* Ridership heatmap circles (behind station markers) */}
      {ridershipCircles.map((s) => (
        <CircleMarker
          key={`ridership-${s.station}`}
          center={[s.latitude!, s.longitude!]}
          radius={s.radius}
          pathOptions={{
            color: s.color,
            fillColor: s.color,
            fillOpacity: 0.35,
            weight: 2,
            opacity: 0.6,
          }}
        >
          <Popup>
            <div style={{ color: "#333", fontSize: 12, lineHeight: 1.6 }}>
              <strong>{s.station}</strong><br />
              Boarding: {s.total_loading}<br />
              Alighting: {s.total_unloading}<br />
              Net flow: {s.net_flow > 0 ? "+" : ""}{s.net_flow}<br />
              Total: {s.volume}
            </div>
          </Popup>
        </CircleMarker>
      ))}

      {/* Station markers */}
      {stations.map((station) => (
        <CircleMarker
          key={station.name}
          center={[station.latitude, station.longitude]}
          radius={8}
          pathOptions={{
            color: station.active ? "#22c55e" : "#6b7280",
            fillColor: station.active ? "#22c55e" : "#6b7280",
            fillOpacity: 0.8,
            weight: 2,
          }}
        >
          <Popup>
            <strong>{station.name}</strong><br />
            {station.active ? "Active" : "Under Repair"}
          </Popup>
        </CircleMarker>
      ))}

      {/* Future track (dimmed) */}
      {futurePositions.length > 1 && (
        <Polyline
          positions={futurePositions}
          pathOptions={{ color: FUTURE_COLOR, weight: 2, opacity: 0.25, dashArray: "4 4" }}
        />
      )}

      {/* Trail: direction/mode-colored runs */}
      {trailRuns.map((run, i) => (
        <Polyline
          key={`trail-${i}-${run.direction}-${run.mode ?? ""}`}
          positions={run.positions}
          pathOptions={{
            color: trailColor(run.direction, run.mode),
            weight: 4,
            opacity: 0.85,
          }}
        />
      ))}

      {/* Ferry marker */}
      {ferryPosition && (
        <Marker position={ferryPosition} icon={ferryIcon}>
          <Popup>
            <div style={{ color: "#333", fontSize: 12 }}>
              <strong>Ferry Position</strong><br />
              Speed: {ferrySpeed.toFixed(1)} kn<br />
              Heading: {ferryHeading.toFixed(0)}&deg;<br />
              Power: {currentPoint?.motor_power_combined?.toFixed(1)} kW<br />
              SOC: {currentPoint?.soc_percent?.toFixed(1)}%<br />
              <span style={{ color: markerColor, fontWeight: "bold" }}>
                {ferrySpeed <= 1
                  ? "Stopped"
                  : isHeadingForward(ferryHeading, currentDir)
                    ? "Forward"
                    : "Maneuvering / Reverse"}
              </span>
            </div>
          </Popup>
        </Marker>
      )}

      {allBoundsPoints.length > 1 && <FitBounds points={allBoundsPoints} />}
      <PanToFerry position={ferryPosition} />
    </MapContainer>
  );
}
