"use client";

import { useMemo, useCallback } from "react";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";

interface Props {
  /** Total number of data points */
  length: number;
  /** Currently selected index */
  currentIndex: number;
  /** Called when the slider value changes */
  onChange: (index: number) => void;
  /** Whether playback is active */
  playing: boolean;
  /** Toggle playback */
  onTogglePlay: () => void;
  /** Playback speed multiplier */
  speed: number;
  /** Change playback speed */
  onSpeedChange: (speed: number) => void;
  /** Formatted time label for current position */
  timeLabel: string;
  /** Formatted time label for start */
  startLabel: string;
  /** Formatted time label for end */
  endLabel: string;
}

const SPEED_OPTIONS = [0.5, 1, 2, 4, 8];

export function TimeSlider({
  length,
  currentIndex,
  onChange,
  playing,
  onTogglePlay,
  speed,
  onSpeedChange,
  timeLabel,
  startLabel,
  endLabel,
}: Props) {
  const sliderValue = useMemo(() => [currentIndex], [currentIndex]);
  const handleChange = useCallback(([v]: number[]) => onChange(v), [onChange]);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        {/* Play/Pause */}
        <Button
          variant="outline"
          size="sm"
          onClick={onTogglePlay}
          className="w-10 h-10 p-0 flex-shrink-0"
          disabled={length === 0}
        >
          {playing ? (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              <rect x="3" y="2" width="4" height="12" rx="1" />
              <rect x="9" y="2" width="4" height="12" rx="1" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              <path d="M4 2l10 6-10 6V2z" />
            </svg>
          )}
        </Button>

        {/* Slider */}
        <div className="flex-1">
          <Slider
            value={sliderValue}
            onValueChange={handleChange}
            min={0}
            max={Math.max(0, length - 1)}
            step={1}
            disabled={length === 0}
          />
        </div>

        {/* Speed selector */}
        <div className="flex items-center gap-1 flex-shrink-0">
          {SPEED_OPTIONS.map((s) => (
            <button
              key={s}
              onClick={() => onSpeedChange(s)}
              className={`text-xs px-1.5 py-0.5 rounded transition-colors ${
                speed === s
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              }`}
            >
              {s}x
            </button>
          ))}
        </div>
      </div>

      {/* Time labels */}
      <div className="flex justify-between text-xs text-muted-foreground px-1">
        <span>{startLabel}</span>
        <span className="font-medium text-foreground">{timeLabel}</span>
        <span>{endLabel}</span>
      </div>
    </div>
  );
}
