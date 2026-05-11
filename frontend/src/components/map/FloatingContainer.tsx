"use client";

import {
  useState,
  useRef,
  useCallback,
  useEffect,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
} from "react";

interface Props {
  children: ReactNode;
  floating: boolean;
  onRestore: () => void;
  /** Condensed stats shown in the drag bar */
  statsLine?: ReactNode;
}

export function FloatingContainer({
  children,
  floating,
  onRestore,
  statsLine,
}: Props) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef(false);
  const offsetRef = useRef({ x: 0, y: 0 });
  const containerRef = useRef<HTMLDivElement>(null);

  const getWidth = () => (typeof window !== "undefined" && window.innerWidth < 480 ? window.innerWidth - 32 : 440);
  const [pipWidth, setPipWidth] = useState(440);

  // Set default position on first float (bottom-right area)
  useEffect(() => {
    if (floating && !pos) {
      const w = getWidth();
      setPipWidth(w);
      setPos({
        x: Math.max(16, window.innerWidth - w - 30),
        y: Math.max(16, window.innerHeight - 440),
      });
    }
  }, [floating, pos]);

  // Reset position when un-floated so next float re-calculates
  useEffect(() => {
    if (!floating) setPos(null);
  }, [floating]);

  const handleMouseDown = useCallback((e: ReactMouseEvent) => {
    dragRef.current = true;
    if (containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      offsetRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }
    e.preventDefault();
  }, []);

  useEffect(() => {
    if (!floating) return;

    const handleMouseMove = (e: globalThis.MouseEvent) => {
      if (!dragRef.current) return;
      setPos({
        x: Math.max(0, Math.min(window.innerWidth - 200, e.clientX - offsetRef.current.x)),
        y: Math.max(0, Math.min(window.innerHeight - 60, e.clientY - offsetRef.current.y)),
      });
    };
    const handleMouseUp = () => {
      dragRef.current = false;
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [floating]);

  if (!floating) return <>{children}</>;
  if (!pos) return null;

  return (
    <div
      ref={containerRef}
      className="fixed z-50 rounded-lg shadow-2xl border border-zinc-700 bg-zinc-900 overflow-hidden"
      style={{ left: pos.x, top: pos.y, width: pipWidth }}
    >
      {/* Drag handle / title bar */}
      <div
        onMouseDown={handleMouseDown}
        className="flex items-center justify-between gap-2 px-3 py-1.5 bg-zinc-800 cursor-grab active:cursor-grabbing select-none border-b border-zinc-700"
      >
        <div className="flex items-center gap-2 min-w-0">
          {/* Grip dots */}
          <svg width="10" height="14" viewBox="0 0 10 14" className="flex-shrink-0 text-zinc-500">
            <circle cx="2" cy="2" r="1.2" fill="currentColor" />
            <circle cx="8" cy="2" r="1.2" fill="currentColor" />
            <circle cx="2" cy="7" r="1.2" fill="currentColor" />
            <circle cx="8" cy="7" r="1.2" fill="currentColor" />
            <circle cx="2" cy="12" r="1.2" fill="currentColor" />
            <circle cx="8" cy="12" r="1.2" fill="currentColor" />
          </svg>
          <span className="text-xs font-medium text-zinc-300 flex-shrink-0">Map</span>
          {/* Condensed stats */}
          {statsLine && (
            <div className="text-[10px] text-zinc-400 font-mono truncate">{statsLine}</div>
          )}
        </div>
        <button
          onClick={onRestore}
          className="flex-shrink-0 text-zinc-400 hover:text-zinc-200 p-0.5 rounded hover:bg-zinc-700 transition-colors"
          title="Restore map"
        >
          {/* Restore icon */}
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="1" y="3" width="8" height="8" rx="1" />
            <path d="M5 3V2a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1h-1" />
          </svg>
        </button>
      </div>
      {children}
    </div>
  );
}
