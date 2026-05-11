"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  type PipelineJob,
  type Segment,
  type Station,
  type FileInfo,
  type WeatherSummary,
  type ComparisonResponse,
  type DailyRidershipSummary,
  type StationRidershipSummary,
  type SegmentRidershipRow,
  type ChargingSession,
  type ChargingTelemetryRow,
  fetchBatched,
  getSegments,
  getStations,
  listFiles,
  getPipelineStatus,
  getWeather,
  getComparisonData,
  getRidershipDates,
  getDailyRidershipSummary,
  getStationRidershipSummary,
  getRidershipSegments,
  getChargingDates,
  getChargingSessions,
  getChargingTelemetry,
  getExistingDates,
  getIdleDates,
} from "./api";

// ── Shared date cache ──────────────────────────────────────────────
let _dateCache: string[] | null = null;
let _datePromise: Promise<string[]> | null = null;

function fetchDatesOnce(): Promise<string[]> {
  if (_dateCache) return Promise.resolve(_dateCache);
  if (!_datePromise) {
    _datePromise = getExistingDates()
      .then((d) => { _dateCache = d; return d; })
      .catch(() => { _datePromise = null; return [] as string[]; });
  }
  return _datePromise;
}

/** Shared hook — deduplicates the getExistingDates fetch across all consumers. */
export function useDates() {
  const [dates, setDates] = useState<string[]>(_dateCache ?? []);
  const [loading, setLoading] = useState(_dateCache === null);

  useEffect(() => {
    if (_dateCache) { setDates(_dateCache); setLoading(false); return; }
    let cancelled = false;
    fetchDatesOnce().then((d) => {
      if (!cancelled) { setDates(d); setLoading(false); }
    });
    return () => { cancelled = true; };
  }, []);

  return { dates, loading };
}

// ── Idle dates cache ──────────────────────────────────────────────
let _idleCache: Set<string> | null = null;
let _idlePromise: Promise<Set<string>> | null = null;

function fetchIdleOnce(): Promise<Set<string>> {
  if (_idleCache) return Promise.resolve(_idleCache);
  if (!_idlePromise) {
    _idlePromise = getIdleDates()
      .then((d) => { _idleCache = new Set(d); return _idleCache; })
      .catch(() => { _idlePromise = null; return new Set<string>(); });
  }
  return _idlePromise;
}

/** Returns a set of dates that are idle (non-operating). */
export function useIdleDates() {
  const [idleDates, setIdleDates] = useState<Set<string>>(_idleCache ?? new Set());
  const [loading, setLoading] = useState(_idleCache === null);

  useEffect(() => {
    if (_idleCache) { setIdleDates(_idleCache); setLoading(false); return; }
    let cancelled = false;
    fetchIdleOnce().then((d) => {
      if (!cancelled) { setIdleDates(d); setLoading(false); }
    });
    return () => { cancelled = true; };
  }, []);

  return { idleDates, loading };
}

export function useFiles() {
  const [files, setFiles] = useState<FileInfo[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setFiles(await listFiles());
    } catch {
      /* empty */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return { files, loading, refresh };
}

export function usePipeline(jobId: string | null) {
  const [job, setJob] = useState<PipelineJob | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!jobId) return;

    const poll = async () => {
      try {
        const j = await getPipelineStatus(jobId);
        setJob(j);
        if (j.status === "complete" || j.status === "error") {
          if (intervalRef.current) clearInterval(intervalRef.current);
        }
      } catch {
        /* empty */
      }
    };

    poll();
    intervalRef.current = setInterval(poll, 1000);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [jobId]);

  return job;
}

export function useSegments(date?: string, direction?: string) {
  const [segments, setSegments] = useState<Segment[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setSegments(await getSegments(date, direction));
    } catch {
      /* empty */
    } finally {
      setLoading(false);
    }
  }, [date, direction]);

  useEffect(() => { refresh(); }, [refresh]);

  return { segments, loading, refresh };
}

export function useStations() {
  const [stations, setStations] = useState<Station[]>([]);

  useEffect(() => {
    getStations().then(setStations).catch(() => {});
  }, []);

  return stations;
}

export function useWeather(date?: string) {
  const [weather, setWeather] = useState<WeatherSummary | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!date) {
      setWeather(null);
      return;
    }
    setLoading(true);
    getWeather(date)
      .then(setWeather)
      .catch(() => setWeather(null))
      .finally(() => setLoading(false));
  }, [date]);

  return { weather, loading };
}

export function useComparisonData(dates: string[]) {
  const [data, setData] = useState<ComparisonResponse | null>(null);
  const [loading, setLoading] = useState(false);

  // Stable key from sorted dates
  const datesKey = [...dates].sort().join(",");

  useEffect(() => {
    if (!datesKey) {
      setData(null);
      return;
    }
    setLoading(true);
    const dateList = datesKey.split(",");
    getComparisonData(dateList)
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [datesKey]);

  return { data, loading };
}

export function useRidershipDates() {
  const [dates, setDates] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getRidershipDates()
      .then(setDates)
      .catch(() => setDates([]))
      .finally(() => setLoading(false));
  }, []);

  return { dates, loading };
}

export function useRidershipSummary() {
  const [dailySummary, setDailySummary] = useState<DailyRidershipSummary[]>([]);
  const [stationSummary, setStationSummary] = useState<StationRidershipSummary[]>([]);
  const [segments, setSegments] = useState<SegmentRidershipRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let done = 0;
    const check = () => { done++; if (done === 3) setLoading(false); };

    getDailyRidershipSummary()
      .then(setDailySummary)
      .catch(() => {})
      .finally(check);

    getStationRidershipSummary()
      .then(setStationSummary)
      .catch(() => {})
      .finally(check);

    getRidershipSegments()
      .then(setSegments)
      .catch(() => {})
      .finally(check);
  }, []);

  return { dailySummary, stationSummary, segments, loading };
}

export function useChargingDates() {
  const [dates, setDates] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getChargingDates()
      .then(setDates)
      .catch(() => setDates([]))
      .finally(() => setLoading(false));
  }, []);

  return { dates, loading };
}

export function useChargingSessions() {
  const [sessions, setSessions] = useState<ChargingSession[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setSessions(await getChargingSessions());
    } catch {
      /* empty */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return { sessions, loading, refresh };
}

export function useChargingTelemetry(date?: string) {
  const [telemetry, setTelemetry] = useState<ChargingTelemetryRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!date) {
      setTelemetry([]);
      return;
    }
    setLoading(true);
    getChargingTelemetry(date)
      .then(setTelemetry)
      .catch(() => setTelemetry([]))
      .finally(() => setLoading(false));
  }, [date]);

  return { telemetry, loading };
}

export function useMultiChargingTelemetry(dates: string[]) {
  const [data, setData] = useState<Record<string, ChargingTelemetryRow[]>>({});
  const [loading, setLoading] = useState(false);

  const datesKey = [...dates].sort().join(",");

  useEffect(() => {
    if (!datesKey) {
      setData({});
      return;
    }
    setLoading(true);
    const dateList = datesKey.split(",");
    const tasks = dateList.map(
      (d) => () => getChargingTelemetry(d).then((rows) => [d, rows] as const),
    );
    fetchBatched(tasks, 3)
      .then((results) => {
        const map: Record<string, ChargingTelemetryRow[]> = {};
        for (const [d, rows] of results) map[d] = rows;
        setData(map);
      })
      .catch(() => setData({}))
      .finally(() => setLoading(false));
  }, [datesKey]);

  return { data, loading };
}
