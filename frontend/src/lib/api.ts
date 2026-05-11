const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "";

async function fetchJSON<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, init);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API error ${res.status}: ${body}`);
  }
  return res.json();
}

// --- Utilities ---

/**
 * Run async tasks in batches to avoid saturating the browser connection pool.
 * Default concurrency: 3 (keeps 3 of the browser's 6 connections free for other requests).
 */
export async function fetchBatched<T>(
  tasks: (() => Promise<T>)[],
  concurrency = 3,
  onProgress?: (completed: number, total: number) => void,
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let nextIdx = 0;
  let completed = 0;

  async function worker() {
    while (nextIdx < tasks.length) {
      const idx = nextIdx++;
      results[idx] = await tasks[idx]();
      completed++;
      onProgress?.(completed, tasks.length);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()),
  );
  return results;
}

// --- Types ---

export interface FileInfo {
  filename: string;
  size_bytes: number;
  date: string | null;
  period: string | null;
  data_type: string | null;
  status: string;
  quality_report: DataQualityReport | null;
}

export interface DataQualityReport {
  filename: string;
  total_rows: number;
  vessel_rows: number;
  valid_rows: number;
  skipped_rows: number;
  error_rows: number;
  gps_coverage_percent: number;
  error_types: Record<string, number>;
  processing_time_seconds: number;
}

export interface PipelineJob {
  job_id: string;
  status: "pending" | "ingesting" | "fetching_weather" | "segmenting" | "computing_stats" | "complete" | "error";
  filenames: string[];
  progress: number;
  message: string;
  error: string | null;
  results: IngestionResult[];
}

export interface IngestionResult {
  status: string;
  filename: string;
  output_path: string | null;
  quality_report: DataQualityReport | null;
  error: string | null;
  row_count: number;
}

export interface Station {
  name: string;
  latitude: number;
  longitude: number;
  geofence_radius_m: number;
  active: boolean;
  order: number;
}

export interface Segment {
  segment_id: string;
  filename: string;
  departure_station: string;
  arrival_station: string;
  direction: string;
  departure_time: string;
  arrival_time: string;
  row_start: number;
  row_end: number;
  // Stats fields (from JOIN)
  distance_km?: number;
  motor_energy_kwh?: number;
  soc_energy_kwh?: number;
  hv_battery_energy_kwh?: number;
  energy_economy_kwh_per_km?: number;
  avg_speed?: number;
  min_speed?: number;
  max_speed?: number;
  mode_speed?: number;
  avg_power?: number;
  min_power?: number;
  max_power?: number;
  mode_power?: number;
  avg_port_power?: number;
  avg_stbd_power?: number;
  duration_seconds?: number;
  first_soc?: number;
  last_soc?: number;
  first_hv_capacity?: number;
  last_hv_capacity?: number;
}

export interface GPSPoint {
  timestamp: string;
  latitude: number;
  longitude: number;
  speed_over_ground: number;
  heading: number;
  motor_power_combined: number;
}

export interface TelemetryRow {
  timestamp: string;
  latitude: number;
  longitude: number;
  speed_over_ground: number;
  heading: number;
  soc_percent: number;
  hv_battery_capacity: number;
  motor_power_combined: number;
  port_motor_power: number;
  stbd_motor_power: number;
  trip_nm: number;
  battery_power: number;
  vessel_state: string;
}

export interface HourlyWeather {
  time: string;
  temperature_c: number | null;
  relative_humidity: number | null;
  wind_speed_kn: number | null;
  wind_direction_deg: number | null;
  wind_gusts_kn: number | null;
  precipitation_mm: number | null;
  cloud_cover_percent: number | null;
  weather_code: number | null;
  pressure_msl_hpa: number | null;
  visibility_m: number | null;
}

export interface HourlyMarine {
  time: string;
  wave_height_m: number | null;
  wave_direction_deg: number | null;
  wave_period_s: number | null;
  ocean_current_velocity_ms: number | null;
  ocean_current_direction_deg: number | null;
}

export interface WeatherSummary {
  date: string;
  temp_min_c: number | null;
  temp_max_c: number | null;
  temp_avg_c: number | null;
  wind_avg_kn: number | null;
  wind_max_gust_kn: number | null;
  wind_dominant_direction: string | null;
  total_precipitation_mm: number | null;
  avg_cloud_cover: number | null;
  avg_humidity: number | null;
  avg_wave_height_m: number | null;
  avg_current_velocity_ms: number | null;
  hourly_weather: HourlyWeather[];
  hourly_marine: HourlyMarine[];
}

// --- Comparison Types ---

export interface DailySummary {
  date: string;
  total_trips: number;
  total_distance_km: number;
  total_motor_energy_kwh: number;
  total_soc_energy_kwh: number;
  avg_energy_economy: number | null;
  downstream_trips: number;
  upstream_trips: number;
  avg_downstream_economy: number | null;
  avg_upstream_economy: number | null;
}

export interface MotionStateEnergy {
  date: string;
  direction: string;
  forward_kwh: number;
  maneuvering_kwh: number;
  reversing_kwh: number;
  stopped_kwh: number;
  total_kwh: number;
  forward_time_hours: number;
  maneuvering_time_hours: number;
  reversing_time_hours: number;
  stopped_time_hours: number;
  total_time_hours: number;
}

export interface SegmentComparisonRow {
  segment_id: string;
  date: string;
  direction: string;
  trip_index: number;
  departure_station: string;
  arrival_station: string;
  distance_km: number;
  motor_energy_kwh: number;
  energy_economy_kwh_per_km: number | null;
  avg_speed: number;
  first_soc: number;
  last_soc: number;
  soc_consumed: number;
  duration_seconds: number;
  wind_speed_kn: number | null;
  wind_direction_deg: number | null;
  temperature_c: number | null;
}

export interface SOCTimeseriesPoint {
  time: string;  // "HH:MM"
  soc: number;
}

export interface DateSOCTimeseries {
  date: string;
  direction: string;
  points: SOCTimeseriesPoint[];
}

export interface ComparisonResponse {
  dates: string[];
  daily_summaries: DailySummary[];
  segments: SegmentComparisonRow[];
  motion_state_energy: MotionStateEnergy[];
  weather_summaries: WeatherSummary[];
  soc_timeseries: DateSOCTimeseries[];
}

// --- Ridership Types ---

export interface DailyRidershipSummary {
  date: string;
  total_boardings: number;
  total_alightings: number;
  peak_pob: number;
  num_stops: number;
}

export interface StationRidershipSummary {
  station: string;
  latitude: number | null;
  longitude: number | null;
  total_loading: number;
  total_unloading: number;
  net_flow: number;
}

export interface RidershipEvent {
  date: string;
  trip_time: string;
  station: string;
  latitude: number | null;
  longitude: number | null;
  loading: number;
  unloading: number;
  passengers_on_board: number | null;
}

export interface SegmentRidershipRow {
  segment_id: string;
  date: string;
  direction: string;
  departure_station: string;
  arrival_station: string;
  passengers_on_board: number | null;
  passenger_load_ratio: number | null;
  energy_economy_kwh_per_km: number | null;
  avg_speed: number | null;
  distance_km: number | null;
}

// --- Charging Types ---

export interface ChargingSession {
  session_id: string;
  date: string;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number | null;
  soc_start: number | null;
  soc_end: number | null;
  energy_added_kwh: number | null;
  avg_power_kw: number | null;
  peak_power_kw: number | null;
  avg_port_temp_c: number | null;
  avg_stbd_temp_c: number | null;
  port_soh: number | null;
  stbd_soh: number | null;
}

export interface ChargingTelemetryRow {
  timestamp: string;
  soc_percent: number | null;
  charger_power_kw: number | null;
  port_temp_c: number | null;
  stbd_temp_c: number | null;
  port_voltage: number | null;
  stbd_voltage: number | null;
  port_current: number | null;
  stbd_current: number | null;
  charger_state: string | null;
}

// --- Chunked Upload Types ---

interface ChunkUploadResponse {
  upload_id: string;
  chunk_index: number;
  chunks_received: number;
  total_chunks: number;
  status: string;
}

export interface UploadProgress {
  filename: string;
  chunksTotal: number;
  chunksUploaded: number;
  percent: number;
}

// --- API Calls ---

export async function uploadFile(file: File): Promise<FileInfo> {
  const form = new FormData();
  form.append("file", file);
  return fetchJSON<FileInfo>("/api/upload", { method: "POST", body: form });
}

const CHUNK_SIZE = 50 * 1024 * 1024; // 50 MB

async function uploadChunk(
  blob: Blob,
  uploadId: string,
  chunkIndex: number,
  totalChunks: number,
  retries = 3,
): Promise<ChunkUploadResponse> {
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const form = new FormData();
      form.append("file", blob, `chunk_${chunkIndex}`);
      form.append("upload_id", uploadId);
      form.append("chunk_index", String(chunkIndex));
      form.append("total_chunks", String(totalChunks));
      return await fetchJSON<ChunkUploadResponse>("/api/upload/chunk", {
        method: "POST",
        body: form,
      });
    } catch (err) {
      if (attempt === retries - 1) throw err;
      // Exponential backoff: 1s, 2s, 4s
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
  throw new Error("uploadChunk: unreachable");
}

export async function uploadFileChunked(
  file: File,
  onProgress?: (p: UploadProgress) => void,
): Promise<FileInfo> {
  // Small files go through the regular endpoint
  if (file.size <= CHUNK_SIZE) {
    onProgress?.({ filename: file.name, chunksTotal: 1, chunksUploaded: 0, percent: 0 });
    const result = await uploadFile(file);
    onProgress?.({ filename: file.name, chunksTotal: 1, chunksUploaded: 1, percent: 100 });
    return result;
  }

  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
  const uploadId = crypto.randomUUID();

  onProgress?.({ filename: file.name, chunksTotal: totalChunks, chunksUploaded: 0, percent: 0 });

  // Upload chunks sequentially
  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, file.size);
    const blob = file.slice(start, end);
    await uploadChunk(blob, uploadId, i, totalChunks);
    onProgress?.({
      filename: file.name,
      chunksTotal: totalChunks,
      chunksUploaded: i + 1,
      percent: Math.round(((i + 1) / totalChunks) * 100),
    });
  }

  // Assemble on server
  return fetchJSON<FileInfo>("/api/upload/assemble", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      upload_id: uploadId,
      filename: file.name,
      total_chunks: totalChunks,
      total_size: file.size,
    }),
  });
}

export async function listFiles(): Promise<FileInfo[]> {
  return fetchJSON<FileInfo[]>("/api/files");
}

export async function runPipeline(filenames: string[]): Promise<PipelineJob> {
  return fetchJSON<PipelineJob>("/api/pipeline/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(filenames),
  });
}

export async function getPipelineStatus(jobId: string): Promise<PipelineJob> {
  return fetchJSON<PipelineJob>(`/api/pipeline/status/${jobId}`);
}

export async function getSegments(date?: string, direction?: string): Promise<Segment[]> {
  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (direction) params.set("direction", direction);
  const qs = params.toString();
  return fetchJSON<Segment[]>(`/api/data/segments${qs ? `?${qs}` : ""}`);
}

export async function getSegmentTelemetry(segmentId: string, signal?: AbortSignal): Promise<TelemetryRow[]> {
  return fetchJSON<TelemetryRow[]>(`/api/data/segments/${segmentId}/telemetry`, signal ? { signal } : undefined);
}

export async function getStatistics(date?: string, direction?: string): Promise<Segment[]> {
  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (direction) params.set("direction", direction);
  const qs = params.toString();
  return fetchJSON<Segment[]>(`/api/data/statistics${qs ? `?${qs}` : ""}`);
}

export async function getGPSTrack(segmentId: string): Promise<GPSPoint[]> {
  return fetchJSON<GPSPoint[]>(`/api/data/gps-track/${segmentId}`);
}

export async function getStations(): Promise<Station[]> {
  return fetchJSON<Station[]>("/api/data/stations");
}

export function getExportUrl(date: string, format: string): string {
  return `${API_URL}/api/data/export/statistics/${date}?format=${format}`;
}

export function getSegmentTelemetryExportUrl(segmentId: string): string {
  return `${API_URL}/api/data/segments/${segmentId}/telemetry/export`;
}

export function getFullDayTelemetryExportUrl(date: string): string {
  return `${API_URL}/api/data/telemetry/export?date=${date}`;
}

export async function getExistingDates(): Promise<string[]> {
  return fetchJSON<string[]>("/api/data/existing-dates");
}

export async function getIdleDates(): Promise<string[]> {
  return fetchJSON<string[]>("/api/data/idle-dates");
}

export async function getWeather(date: string): Promise<WeatherSummary | null> {
  try {
    return await fetchJSON<WeatherSummary>(`/api/data/weather?date=${date}`);
  } catch {
    return null;
  }
}

export async function getComparisonData(dates: string[]): Promise<ComparisonResponse> {
  return fetchJSON<ComparisonResponse>(
    `/api/data/compare?dates=${encodeURIComponent(dates.join(","))}`
  );
}

// --- Ridership API ---

export async function getRidershipDates(): Promise<string[]> {
  return fetchJSON<string[]>("/api/ridership/dates");
}

export async function getDailyRidership(date: string): Promise<RidershipEvent[]> {
  return fetchJSON<RidershipEvent[]>(`/api/ridership/daily?date=${date}`);
}

export async function getDailyRidershipSummary(): Promise<DailyRidershipSummary[]> {
  return fetchJSON<DailyRidershipSummary[]>("/api/ridership/summary/daily");
}

export async function getStationRidershipSummary(): Promise<StationRidershipSummary[]> {
  return fetchJSON<StationRidershipSummary[]>("/api/ridership/summary/stations");
}

export async function getRidershipSegments(): Promise<SegmentRidershipRow[]> {
  return fetchJSON<SegmentRidershipRow[]>("/api/ridership/segments");
}

// --- Vessel Field Categories (for raw export) ---

export interface VesselField { key: string; type: string }
export interface VesselFieldCategory { name: string; fields: VesselField[] }

export async function getVesselFields(): Promise<VesselFieldCategory[]> {
  const data = await fetchJSON<{ categories: VesselFieldCategory[] }>("/api/data/vessel-fields");
  return data.categories;
}

export async function exportCustomTelemetry(date: string, fields: string[]): Promise<void> {
  const res = await fetch(`${API_URL}/api/data/telemetry/export-custom`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date, fields }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Export failed ${res.status}: ${body}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const safeDate = date.replace(/-/g, "");
  a.download = `telemetry_custom_${safeDate}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// --- Off-Data API ---

export async function getOffDates(): Promise<string[]> {
  return fetchJSON<string[]>("/api/data/off-dates");
}

export async function exportOffTelemetry(date: string, fields: string[]): Promise<void> {
  const res = await fetch(`${API_URL}/api/data/telemetry/export-off`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date, fields }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Export failed ${res.status}: ${body}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const safeDate = date.replace(/-/g, "");
  a.download = `telemetry_off_${safeDate}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// --- Chart-in-Excel export ---

export async function exportChartExcel(
  filename: string,
  columns: { header: string; key: string; width?: number }[],
  rows: Record<string, unknown>[],
  sheetName: string,
  chartSpec: {
    type: string;
    style?: string;
    title?: string;
    categories_key: string;
    series: { key: string; label: string; color: string }[];
    y_axis_title?: string;
    x_axis_title?: string;
  },
): Promise<void> {
  const res = await fetch(`${API_URL}/api/data/export/chart-excel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename,
      sheet_name: sheetName,
      columns: columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 15 })),
      rows,
      chart_spec: chartSpec,
    }),
  });
  if (!res.ok) throw new Error(`Chart export failed: ${res.status}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${filename}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// --- Charging API ---

export async function getChargingDates(): Promise<string[]> {
  return fetchJSON<string[]>("/api/charging/dates");
}

export async function getChargingSessions(): Promise<ChargingSession[]> {
  return fetchJSON<ChargingSession[]>("/api/charging/sessions");
}

export async function getChargingTelemetry(date: string): Promise<ChargingTelemetryRow[]> {
  return fetchJSON<ChargingTelemetryRow[]>(`/api/charging/telemetry?date=${date}`);
}

