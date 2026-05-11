"use client";

import { memo, useState, useEffect, useMemo } from "react";
import {
  ComposedChart, Area, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import { getDailyRidership, type RidershipEvent } from "@/lib/api";

interface Props {
  selectedDate: string;
}

export const PassengerTimelineChart = memo(function PassengerTimelineChart({ selectedDate }: Props) {
  const [events, setEvents] = useState<RidershipEvent[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!selectedDate) { setEvents([]); return; }
    setLoading(true);
    getDailyRidership(selectedDate)
      .then(setEvents)
      .catch(() => setEvents([]))
      .finally(() => setLoading(false));
  }, [selectedDate]);

  const chartData = useMemo(
    () =>
      events.map((e) => ({
        time: e.trip_time.slice(0, 5), // "HH:MM"
        station: e.station,
        passengers_on_board: e.passengers_on_board ?? 0,
        loading: e.loading,
        unloading: e.unloading,
      })),
    [events],
  );

  return (
    <div>
      {loading && (
        <div className="flex items-center justify-center h-[340px] text-muted-foreground text-sm">
          Loading...
        </div>
      )}

      {!loading && !selectedDate && (
        <div className="flex items-center justify-center h-[340px] text-muted-foreground text-sm">
          Select a date to view the passenger timeline
        </div>
      )}

      {!loading && selectedDate && chartData.length === 0 && (
        <div className="flex items-center justify-center h-[340px] text-muted-foreground text-sm">
          No ridership events for this date
        </div>
      )}

      {!loading && chartData.length > 0 && (
        <ResponsiveContainer width="100%" height={340}>
          <ComposedChart data={chartData} margin={{ top: 5, right: 15, bottom: 25, left: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
            <XAxis
              dataKey="time"
              tick={{ fill: "#9ca3af", fontSize: 10 }}
              label={{ value: "Time", position: "insideBottom", offset: -10, fill: "#9ca3af", fontSize: 11 }}
              interval={Math.max(0, Math.floor(chartData.length / 12))}
            />
            <YAxis
              tick={{ fill: "#9ca3af", fontSize: 11 }}
              label={{ value: "Passengers", angle: -90, position: "insideLeft", fill: "#9ca3af", fontSize: 11 }}
            />
            <Tooltip
              contentStyle={{ backgroundColor: "#1f2937", border: "1px solid #374151", borderRadius: 8, fontSize: 12 }}
              labelFormatter={(label, payload) => {
                const p = payload?.[0]?.payload;
                return p ? `${label} — ${p.station}` : label;
              }}
            />
            <Legend verticalAlign="top" wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
            <Area
              type="stepAfter"
              dataKey="passengers_on_board"
              name="On Board"
              stroke="#14b8a6"
              fill="#14b8a6"
              fillOpacity={0.2}
              strokeWidth={2}
              isAnimationActive={false}
            />
            <Bar
              dataKey="loading"
              name="Boarded"
              fill="#22c55e"
              isAnimationActive={false}
              barSize={8}
            />
            <Bar
              dataKey="unloading"
              name="Alighted"
              fill="#ef4444"
              isAnimationActive={false}
              barSize={8}
            />
          </ComposedChart>
        </ResponsiveContainer>
      )}
    </div>
  );
});
