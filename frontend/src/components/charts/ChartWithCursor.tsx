"use client";

import { type ReactNode, useRef, useCallback, useEffect, useState } from "react";
import { exportToExcel, type ExportColumn } from "@/lib/excel";
import { exportChartExcel } from "@/lib/api";
import type { ChartSpec } from "@/components/ChartCard";

export interface ChartWithCursorExportData {
  columns: ExportColumn[];
  rows: Record<string, unknown>[];
  sheetName?: string;
  chartSpec?: ChartSpec;
}

interface Props {
  children: ReactNode;
  /** Current index into the data array */
  currentIndex: number;
  /** Total number of data points */
  dataLength: number;
  /** Chart height in px (must match the chart's ResponsiveContainer height) */
  chartHeight: number;
  /** Filename used when downloading (no extension) */
  downloadName?: string;
  /** Override cursor position as 0-1 fraction (for non-linear x-axes) */
  cursorPercent?: number;
  /** When provided, enables a 3-option export dropdown */
  exportData?: ChartWithCursorExportData;
}

function downloadChartAsPng(container: HTMLDivElement, filename: string) {
  // Recharts uses "recharts-surface" class for BOTH the main chart SVG
  // and small legend icon SVGs (~14x14). Pick the largest one.
  const candidates = container.querySelectorAll("svg.recharts-surface");
  let best: SVGElement | null = null;
  let bestArea = 0;
  candidates.forEach((s) => {
    const area = s.clientWidth * s.clientHeight;
    if (area > bestArea) {
      bestArea = area;
      best = s as SVGElement;
    }
  });
  if (!best || bestArea < 100) return;
  const svg: SVGElement = best;

  const w = svg.clientWidth || svg.getBoundingClientRect().width;
  const h = svg.clientHeight || svg.getBoundingClientRect().height;
  if (w === 0 || h === 0) return;

  // Deep clone and set explicit dimensions + namespace
  const clone = svg.cloneNode(true) as SVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));

  // Inline computed styles on all elements so they render in the exported image.
  const origEls = svg.querySelectorAll("*");
  const cloneEls = clone.querySelectorAll("*");
  for (let i = 0; i < origEls.length; i++) {
    const computed = window.getComputedStyle(origEls[i]);
    const el = cloneEls[i] as SVGElement | HTMLElement;
    if (origEls[i].tagName === "text" || origEls[i].tagName === "tspan") {
      el.setAttribute("fill", computed.fill || "#d4d4d8");
      el.style.fontSize = computed.fontSize;
      el.style.fontFamily = computed.fontFamily;
    }
  }

  const svgData = new XMLSerializer().serializeToString(clone);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const scale = 2;
  canvas.width = w * scale;
  canvas.height = h * scale;

  // Collect any data-chart-label overlays to draw on the canvas after the SVG
  const svgRect = svg.getBoundingClientRect();
  const labelEls = container.querySelectorAll("[data-chart-label]");
  const labelsToDraw: { text: string; color: string; x: number; y: number }[] = [];
  labelEls.forEach((el) => {
    const htmlEl = el as HTMLElement;
    const rect = htmlEl.getBoundingClientRect();
    labelsToDraw.push({
      text: htmlEl.getAttribute("data-label-text") || htmlEl.textContent || "",
      color: htmlEl.getAttribute("data-label-color") || "#d4d4d8",
      x: rect.left - svgRect.left + rect.width / 2,
      y: rect.top - svgRect.top + rect.height,
    });
  });

  const img = new Image();
  img.onload = () => {
    ctx.scale(scale, scale);
    ctx.fillStyle = "#18181b";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    // Draw overlay labels onto the canvas
    for (const label of labelsToDraw) {
      ctx.font = "bold 13px sans-serif";
      ctx.fillStyle = label.color;
      ctx.textAlign = "center";
      ctx.fillText(label.text, label.x, label.y);
    }

    const a = document.createElement("a");
    a.download = `${filename}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
  };

  // Encode SVG as a data URI — use Blob URL to avoid btoa encoding issues
  const blob = new Blob([svgData], { type: "image/svg+xml;charset=utf-8" });
  img.src = URL.createObjectURL(blob);
}

/**
 * Wraps a Recharts chart and overlays a CSS-based cursor line.
 * Also provides a download button (PNG-only or 3-option dropdown).
 */
export function ChartWithCursor({
  children,
  currentIndex,
  dataLength,
  chartHeight,
  downloadName,
  cursorPercent,
  exportData,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const boundsRef = useRef<{ left: number; width: number; top: number; bottom: number } | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  // Close dropdown on outside click
  useEffect(() => {
    if (!dropdownOpen) return;
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [dropdownOpen]);

  const handleDownloadPng = useCallback(() => {
    if (!containerRef.current) return;
    downloadChartAsPng(containerRef.current, downloadName ?? "chart");
  }, [downloadName]);

  const handleDownloadExcel = useCallback(async () => {
    if (!exportData || !downloadName) return;
    if (exportData.chartSpec) {
      await exportChartExcel(
        downloadName,
        exportData.columns,
        exportData.rows,
        exportData.sheetName ?? "Sheet1",
        exportData.chartSpec,
      );
    } else {
      await exportToExcel(
        `${downloadName}.xlsx`,
        exportData.columns,
        exportData.rows,
        exportData.sheetName,
      );
    }
  }, [downloadName, exportData]);

  const handleAction = useCallback(async (action: "png" | "excel" | "both") => {
    setDropdownOpen(false);
    if (action === "png") handleDownloadPng();
    else if (action === "excel") await handleDownloadExcel();
    else {
      handleDownloadPng();
      await handleDownloadExcel();
    }
  }, [handleDownloadPng, handleDownloadExcel]);

  // Measure the actual Recharts plot area to position the cursor precisely.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || dataLength <= 1) return;

    const measure = () => {
      const grid = el.querySelector(".recharts-cartesian-grid");
      if (!grid) return;
      const containerRect = el.getBoundingClientRect();
      const gridRect = grid.getBoundingClientRect();
      boundsRef.current = {
        left: gridRect.left - containerRect.left,
        width: gridRect.width,
        top: gridRect.top - containerRect.top,
        bottom: containerRect.bottom - gridRect.bottom,
      };
      updateCursor();
    };

    const timer = setTimeout(measure, 150);
    const timer2 = setTimeout(measure, 500);
    const observer = new ResizeObserver(measure);
    observer.observe(el);

    return () => {
      clearTimeout(timer);
      clearTimeout(timer2);
      observer.disconnect();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataLength]);

  // Update cursor position directly via DOM
  const updateCursor = useCallback(() => {
    const cursor = cursorRef.current;
    const bounds = boundsRef.current;
    if (!cursor || !bounds || dataLength <= 1) {
      if (cursor) cursor.style.display = "none";
      return;
    }
    const progress = cursorPercent ?? currentIndex / (dataLength - 1);
    const left = bounds.left + progress * bounds.width;
    cursor.style.display = "block";
    cursor.style.left = `${left}px`;
    cursor.style.top = `${bounds.top}px`;
    cursor.style.bottom = `${bounds.bottom}px`;
  }, [currentIndex, dataLength, cursorPercent]);

  useEffect(() => {
    updateCursor();
  }, [updateCursor]);

  return (
    <div ref={containerRef} className="relative">
      {children}
      {/* Cursor line */}
      {dataLength > 1 && (
        <div
          ref={cursorRef}
          className="absolute pointer-events-none"
          style={{
            display: "none",
            width: 2,
            backgroundColor: "#c084fc",
            opacity: 0.7,
            borderRadius: 1,
          }}
        />
      )}
      {/* Download button */}
      {downloadName && !exportData && (
        <button
          onClick={handleDownloadPng}
          className="absolute top-1 right-1 z-10 p-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200 transition-colors"
          title="Download as PNG"
        >
          <DownloadIcon />
        </button>
      )}
      {/* Download dropdown (when exportData is provided) */}
      {downloadName && exportData && (
        <div ref={dropdownRef} className="absolute top-1 right-1 z-10">
          <button
            onClick={() => setDropdownOpen((v) => !v)}
            className="p-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200 transition-colors"
            title="Download options"
          >
            <DownloadIcon />
          </button>
          {dropdownOpen && (
            <div className="absolute right-0 top-full mt-1 bg-zinc-900 border border-zinc-700 rounded-md shadow-lg py-1 min-w-[120px]">
              <button
                onClick={() => handleAction("png")}
                className="w-full text-left px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white transition-colors"
              >
                PNG
              </button>
              {exportData?.chartSpec ? (
                <button
                  onClick={() => handleAction("excel")}
                  className="w-full text-left px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white transition-colors"
                >
                  Edit in Excel
                </button>
              ) : (
                <>
                  <button
                    onClick={() => handleAction("excel")}
                    className="w-full text-left px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white transition-colors"
                  >
                    Data (Excel)
                  </button>
                  <button
                    onClick={() => handleAction("both")}
                    className="w-full text-left px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white transition-colors"
                  >
                    Both
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DownloadIcon() {
  return (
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
      <path d="M8 2v8M5 7l3 3 3-3M3 12h10" />
    </svg>
  );
}
