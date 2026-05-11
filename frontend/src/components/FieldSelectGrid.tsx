"use client";

import { useState, useEffect, useCallback } from "react";
import {
  getVesselFields,
  type VesselFieldCategory,
} from "@/lib/api";

// The 19 fields currently extracted during ingestion — used as default selection
const DEFAULT_FIELDS = new Set([
  "currentPositionLatitude",
  "currentPositionLongitude",
  "speedOverGround",
  "currentHeading",
  "batteryStateOfChargePercent",
  "hvBatteryCapacity",
  "motorPowerCombined",
  "portMotorPower",
  "stbdMotorPower",
  "trip",
  "currentBatteryPower",
  "vesselState",
  "sogValid",
  "portBatteryStateOfChargePercent",
  "portRpmShaft",
  "stbdRpmShaft",
  "portThrottleGearState",
  "stbdThrottleGearState",
  "headingDestination",
  "distanceDestination",
]);

interface FieldSelectGridProps {
  open: boolean;
  selected: Set<string>;
  onSelectedChange: (s: Set<string>) => void;
}

export function useFieldSelect(open: boolean) {
  const [categories, setCategories] = useState<VesselFieldCategory[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(DEFAULT_FIELDS));

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    getVesselFields()
      .then((cats) => { if (!cancelled) setCategories(cats); })
      .catch((err) => { if (!cancelled) setError(String(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open]);

  return { categories, loading, error, selected, setSelected };
}

export function FieldSelectGrid({
  open,
  selected,
  onSelectedChange,
}: FieldSelectGridProps) {
  const { categories, loading, error } = useFieldSelectCategories(open);
  const totalFields = categories.reduce((n, c) => n + c.fields.length, 0);

  const toggle = useCallback((key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onSelectedChange(next);
  }, [selected, onSelectedChange]);

  const toggleCategory = useCallback(
    (cat: VesselFieldCategory, on: boolean) => {
      const next = new Set(selected);
      for (const f of cat.fields) {
        if (on) next.add(f.key);
        else next.delete(f.key);
      }
      onSelectedChange(next);
    },
    [selected, onSelectedChange],
  );

  const selectAll = useCallback(() => {
    onSelectedChange(new Set(categories.flatMap((c) => c.fields.map((f) => f.key))));
  }, [categories, onSelectedChange]);

  const deselectAll = useCallback(() => {
    onSelectedChange(new Set());
  }, [onSelectedChange]);

  return {
    categories,
    loading,
    error,
    totalFields,
    toolbar: (
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-2 items-center">
          <button onClick={selectAll} className="text-xs text-primary hover:underline">
            Select All
          </button>
          <span className="text-xs text-muted-foreground">/</span>
          <button onClick={deselectAll} className="text-xs text-primary hover:underline">
            Deselect All
          </button>
        </div>
        <span className="text-xs text-muted-foreground font-mono tabular-nums">
          {selected.size} / {totalFields} selected
        </span>
      </div>
    ),
    grid: (
      <div className="flex-1 overflow-y-auto min-h-0">
        {loading && (
          <div className="flex items-center justify-center py-12">
            <p className="text-sm text-muted-foreground animate-pulse">Loading fields...</p>
          </div>
        )}
        {error && !loading && (
          <div className="text-sm text-destructive py-4 text-center">{error}</div>
        )}
        {!loading && !error && categories.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {categories.map((cat) => {
              const catKeys = cat.fields.map((f) => f.key);
              const allOn = catKeys.every((k) => selected.has(k));
              const someOn = !allOn && catKeys.some((k) => selected.has(k));
              return (
                <div key={cat.name} className="rounded-lg border border-border p-3">
                  <label className="flex items-center gap-2 mb-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allOn}
                      ref={(el) => { if (el) el.indeterminate = someOn; }}
                      onChange={() => toggleCategory(cat, !allOn)}
                      className="rounded border-border"
                    />
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {cat.name}
                    </span>
                    <span className="ml-auto text-[10px] text-muted-foreground font-mono">
                      {catKeys.filter((k) => selected.has(k)).length}/{catKeys.length}
                    </span>
                  </label>
                  <div className="space-y-0.5 max-h-[200px] overflow-y-auto">
                    {cat.fields.map((f) => (
                      <label
                        key={f.key}
                        className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-muted/50 cursor-pointer text-xs"
                      >
                        <input
                          type="checkbox"
                          checked={selected.has(f.key)}
                          onChange={() => toggle(f.key)}
                          className="rounded border-border"
                        />
                        <span className="truncate" title={f.key}>{f.key}</span>
                        <span className="ml-auto text-[10px] text-muted-foreground">{f.type}</span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    ),
  };
}

function useFieldSelectCategories(open: boolean) {
  const [categories, setCategories] = useState<VesselFieldCategory[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    getVesselFields()
      .then((cats) => { if (!cancelled) setCategories(cats); })
      .catch((err) => { if (!cancelled) setError(String(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open]);

  return { categories, loading, error };
}
