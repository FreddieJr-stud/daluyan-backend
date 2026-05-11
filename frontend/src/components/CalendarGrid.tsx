"use client";

import { useState, useMemo, useRef, useCallback } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const DAY_HEADERS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

interface SingleProps {
  availableDates: string[];
  extraDates?: string[];
  disabledDates?: Set<string>;
  disabledTooltip?: string;
  value: string;
  onChange: (date: string) => void;
  mode: "single";
  defaultCollapsed?: boolean;
  loading?: boolean;
}

interface MultiProps {
  availableDates: string[];
  extraDates?: string[];
  disabledDates?: Set<string>;
  disabledTooltip?: string;
  value: string[];
  onChange: (dates: string[]) => void;
  mode: "multi";
  defaultCollapsed?: boolean;
  loading?: boolean;
}

type Props = SingleProps | MultiProps;

function formatShortDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function monthKey(dateStr: string): string {
  return dateStr.slice(0, 7);
}

function formatMonth(key: string): string {
  const [y, m] = key.split("-");
  const d = new Date(Number(y), Number(m) - 1);
  return d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

/** Build a 7-column grid for a month, placing days in their correct weekday columns. */
function buildMonthGrid(year: number, month: number, availableSet: Set<string>): (string | null)[][] {
  const daysInMonth = new Date(year, month, 0).getDate();
  const rows: (string | null)[][] = [];
  let currentRow: (string | null)[] = [];

  // First day of month: get its weekday (Mon=0 ... Sun=6)
  const firstDay = new Date(year, month - 1, 1);
  const startDow = (firstDay.getDay() + 6) % 7; // convert Sun=0 to Mon-based

  // Fill leading blanks
  for (let i = 0; i < startDow; i++) currentRow.push(null);

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    currentRow.push(availableSet.has(dateStr) ? dateStr : null);

    if (currentRow.length === 7) {
      rows.push(currentRow);
      currentRow = [];
    }
  }

  // Fill trailing blanks
  if (currentRow.length > 0) {
    while (currentRow.length < 7) currentRow.push(null);
    rows.push(currentRow);
  }

  return rows;
}

export function CalendarGrid(props: Props) {
  const { availableDates, extraDates, disabledDates, disabledTooltip, mode, loading } = props;

  const hasSelection = mode === "single"
    ? !!(props as SingleProps).value
    : (props as MultiProps).value.length > 0;

  const [collapsed, setCollapsed] = useState(props.defaultCollapsed ?? false);

  // Range selection state (multi mode only)
  const [rangeMode, setRangeMode] = useState(false);
  const [rangeStart, setRangeStart] = useState<string | null>(null);
  const lastClickedRef = useRef<string | null>(null);

  // Merge available + extra dates
  const allDates = useMemo(() => {
    const set = new Set([...availableDates, ...(extraDates ?? [])]);
    return Array.from(set).sort();
  }, [availableDates, extraDates]);

  const availableSet = useMemo(() => new Set(allDates), [allDates]);

  // Group by month, most-recent first
  const months = useMemo(() => {
    const map = new Map<string, true>();
    for (const d of allDates) map.set(monthKey(d), true);
    return Array.from(map.keys()).sort((a, b) => b.localeCompare(a));
  }, [allDates]);

  // Dates grouped by month key
  const datesByMonth = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const d of allDates) {
      const mk = monthKey(d);
      if (!map.has(mk)) map.set(mk, []);
      map.get(mk)!.push(d);
    }
    return map;
  }, [allDates]);

  // Selected set for multi mode
  const selectedSet = useMemo(() => {
    if (mode === "multi") return new Set((props as MultiProps).value);
    return new Set<string>();
  }, [mode, mode === "multi" ? (props as MultiProps).value : null]);

  /** Get all available dates between two dates (inclusive), sorted. */
  const getDatesInRange = useCallback((a: string, b: string): string[] => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    return allDates.filter((d) => d >= lo && d <= hi);
  }, [allDates]);

  if (loading) {
    return (
      <div className="rounded-lg border border-border bg-card p-6 text-center text-muted-foreground animate-pulse">
        Loading dates...
      </div>
    );
  }

  if (allDates.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-card p-6 text-center text-muted-foreground">
        <p className="font-medium">No processed dates available</p>
        <p className="text-sm mt-1">Upload and process CSV files first from the Upload page.</p>
      </div>
    );
  }

  // Single-mode collapsed summary bar
  if (mode === "single" && collapsed && hasSelection) {
    const val = (props as SingleProps).value;
    return (
      <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-2.5">
        <span className="text-sm font-medium">{formatShortDate(val)}</span>
        <button
          onClick={() => setCollapsed(false)}
          className="text-sm text-primary hover:underline underline-offset-2"
        >
          Change
        </button>
      </div>
    );
  }

  function handleSingleClick(date: string) {
    (props as SingleProps).onChange(date);
    setCollapsed(true);
  }

  function handleMultiClick(date: string, shiftKey: boolean) {
    const p = props as MultiProps;

    // "Select Range" button mode
    if (rangeMode) {
      if (!rangeStart) {
        // First click: set range start
        setRangeStart(date);
        return;
      }
      // Second click: fill range and exit range mode
      const rangeDates = getDatesInRange(rangeStart, date);
      const merged = new Set([...p.value, ...rangeDates]);
      p.onChange(Array.from(merged).sort());
      setRangeStart(null);
      setRangeMode(false);
      lastClickedRef.current = date;
      return;
    }

    // Shift+Click: range from last clicked date
    if (shiftKey && lastClickedRef.current) {
      const rangeDates = getDatesInRange(lastClickedRef.current, date);
      const merged = new Set([...p.value, ...rangeDates]);
      p.onChange(Array.from(merged).sort());
      lastClickedRef.current = date;
      return;
    }

    // Normal toggle
    lastClickedRef.current = date;
    if (selectedSet.has(date)) {
      p.onChange(p.value.filter((d) => d !== date));
    } else {
      p.onChange([...p.value, date]);
    }
  }

  function handleSelectAll() {
    (props as MultiProps).onChange([...allDates]);
  }

  function handleClear() {
    (props as MultiProps).onChange([]);
    setRangeStart(null);
    setRangeMode(false);
  }

  function handleRemoveDate(date: string) {
    const p = props as MultiProps;
    p.onChange(p.value.filter((d) => d !== date));
  }

  function toggleRangeMode() {
    if (rangeMode) {
      // Cancel range mode
      setRangeMode(false);
      setRangeStart(null);
    } else {
      setRangeMode(true);
      setRangeStart(null);
    }
  }

  return (
    <div className="rounded-lg border border-border bg-card p-4 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">
          {mode === "single" ? "Select a Date" : "Select Dates to Compare"}
        </h3>
        <div className="flex gap-2">
          {mode === "multi" && (
            <>
              <Button
                variant={rangeMode ? "default" : "outline"}
                size="sm"
                onClick={toggleRangeMode}
              >
                {rangeMode
                  ? rangeStart
                    ? "Pick end date..."
                    : "Pick start date..."
                  : "Select Range"}
              </Button>
              <Button variant="outline" size="sm" onClick={handleSelectAll}>
                Select All
              </Button>
              <Button variant="outline" size="sm" onClick={handleClear}>
                Clear
              </Button>
            </>
          )}
          {mode === "single" && hasSelection && (
            <button
              onClick={() => setCollapsed(true)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Collapse
            </button>
          )}
        </div>
      </div>

      {/* Range mode hint */}
      {mode === "multi" && rangeMode && (
        <p className="text-xs text-muted-foreground">
          {rangeStart
            ? <>Range start: <span className="font-medium text-foreground">{formatShortDate(rangeStart)}</span> — now click the end date. <button onClick={toggleRangeMode} className="text-primary hover:underline">Cancel</button></>
            : "Click a start date to begin the range."}
        </p>
      )}

      {/* Month cards grid */}
      <div
        className="grid gap-4"
        style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}
      >
        {months.map((mk) => {
          const [y, m] = mk.split("-").map(Number);
          const grid = buildMonthGrid(y, m, availableSet);

          const monthDates = datesByMonth.get(mk) ?? [];
          const selectableMonthDates = monthDates.filter((d) => !disabledDates?.has(d));
          const allMonthSelected = mode === "multi" && selectableMonthDates.length > 0 && selectableMonthDates.every((d) => selectedSet.has(d));

          function handleMonthToggle() {
            const p = props as MultiProps;
            if (allMonthSelected) {
              // Deselect all selectable dates in this month
              const monthSet = new Set(selectableMonthDates);
              p.onChange(p.value.filter((d) => !monthSet.has(d)));
            } else {
              // Select all selectable dates in this month
              const merged = new Set([...p.value, ...selectableMonthDates]);
              p.onChange(Array.from(merged).sort());
            }
          }

          return (
            <div
              key={mk}
              className="rounded-lg border border-border bg-muted/30 p-3 space-y-2"
            >
              <div className="flex items-center justify-between border-b border-border pb-1.5">
                <h4 className="text-xs font-semibold text-muted-foreground">
                  {formatMonth(mk)}
                </h4>
                {mode === "multi" && selectableMonthDates.length > 0 && (
                  <button
                    onClick={handleMonthToggle}
                    className="text-[10px] text-primary hover:underline underline-offset-2"
                  >
                    {allMonthSelected ? "Deselect" : "Select All"}
                  </button>
                )}
              </div>
              {/* Day-of-week headers */}
              <div className="grid grid-cols-7 gap-0.5 text-center">
                {DAY_HEADERS.map((dh) => (
                  <span key={dh} className="text-[10px] text-muted-foreground font-medium py-0.5">
                    {dh}
                  </span>
                ))}
              </div>
              {/* Day grid */}
              <div className="space-y-0.5">
                {grid.map((row, ri) => (
                  <div key={ri} className="grid grid-cols-7 gap-0.5">
                    {row.map((cell, ci) => {
                      if (!cell) {
                        return <div key={ci} className="w-full aspect-square" />;
                      }
                      const dayNum = new Date(cell + "T00:00:00").getDate();
                      const isSelected = mode === "single"
                        ? (props as SingleProps).value === cell
                        : selectedSet.has(cell);
                      const isRangeStart = mode === "multi" && rangeMode && rangeStart === cell;
                      const isDisabled = disabledDates?.has(cell) ?? false;

                      return (
                        <button
                          key={ci}
                          disabled={isDisabled}
                          title={isDisabled ? (disabledTooltip ?? "Unavailable") : undefined}
                          onClick={(e) =>
                            mode === "single"
                              ? handleSingleClick(cell)
                              : handleMultiClick(cell, e.shiftKey)
                          }
                          className={`w-full aspect-square rounded text-xs font-medium transition-colors ${
                            isDisabled
                              ? "bg-muted/40 text-muted-foreground/40 cursor-not-allowed line-through"
                              : isRangeStart
                              ? "ring-2 ring-primary bg-primary/20 text-primary"
                              : isSelected
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted text-foreground hover:bg-accent cursor-pointer"
                          }`}
                        >
                          {dayNum}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Multi-select: selected badges */}
      {mode === "multi" && (props as MultiProps).value.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
          <span className="text-xs text-muted-foreground">
            Selected ({(props as MultiProps).value.length}):
          </span>
          {(props as MultiProps).value.map((d) => (
            <Badge
              key={d}
              variant="secondary"
              className="cursor-pointer hover:bg-destructive/20"
              onClick={() => handleRemoveDate(d)}
            >
              {formatShortDate(d)} &times;
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
