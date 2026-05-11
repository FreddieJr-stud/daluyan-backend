"use client";

import { useRef, useCallback, useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toPng } from "html-to-image";
import { exportToExcel, type ExportColumn } from "@/lib/excel";
import { exportChartExcel } from "@/lib/api";

export interface ChartSeriesSpec {
  key: string;
  label: string;
  color: string;
}

export interface ChartSpec {
  type: "bar" | "line" | "area";
  style?: "grouped" | "stacked";
  title?: string;
  categories_key: string;
  series: ChartSeriesSpec[];
  y_axis_title?: string;
  x_axis_title?: string;
}

export interface ChartExportData {
  columns: ExportColumn[];
  rows: Record<string, unknown>[];
  sheetName?: string;
  chartSpec?: ChartSpec;
}

interface Props {
  title: string;
  filename: string;
  children: React.ReactNode;
  exportData?: ChartExportData;
  dataOnly?: boolean;
}

export function ChartCard({ title, filename, children, exportData, dataOnly }: Props) {
  const chartRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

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

  const downloadPng = useCallback(async () => {
    if (!chartRef.current) return;

    // --- Temporarily restyle for white-background export ---

    // Swap white strokes to dark so they remain visible
    const whiteStrokes = chartRef.current.querySelectorAll<SVGElement>(
      'path[stroke="#ffffff"], line[stroke="#ffffff"]'
    );
    whiteStrokes.forEach((el) => el.setAttribute("stroke", "#333333"));

    // Swap all SVG text fills to black (axis labels, tick marks, etc.)
    const textEls = chartRef.current.querySelectorAll<SVGElement>("text");
    const origFills: string[] = [];
    textEls.forEach((el) => {
      origFills.push(el.getAttribute("fill") ?? "");
      el.setAttribute("fill", "#000000");
    });

    // Set legend text to black
    const legendTexts = chartRef.current.querySelectorAll<HTMLElement>(
      ".recharts-legend-item-text"
    );
    const origLegendTextColors: string[] = [];
    legendTexts.forEach((el) => {
      origLegendTextColors.push(el.style.color);
      el.style.color = "#000000";
    });

    // Add black border to legend icon shapes
    const legendIcons = chartRef.current.querySelectorAll<SVGElement>(
      ".recharts-legend-icon path, .recharts-legend-icon rect, .recharts-surface path"
    );
    const origIconStrokes: (string | null)[] = [];
    const insideLegend = (el: Element) => !!el.closest(".recharts-legend-wrapper");
    const filteredIcons = Array.from(legendIcons).filter(insideLegend);
    filteredIcons.forEach((el) => {
      origIconStrokes.push(el.getAttribute("stroke"));
      el.setAttribute("stroke", "#000000");
      el.setAttribute("stroke-width", "1");
    });

    const dataUrl = await toPng(chartRef.current, {
      backgroundColor: "#ffffff",
      pixelRatio: 2,
      skipFonts: true,
    });

    // --- Restore original styles ---
    whiteStrokes.forEach((el) => el.setAttribute("stroke", "#ffffff"));
    textEls.forEach((el, i) => {
      if (origFills[i]) el.setAttribute("fill", origFills[i]);
      else el.removeAttribute("fill");
    });
    legendTexts.forEach((el, i) => {
      el.style.color = origLegendTextColors[i];
    });
    filteredIcons.forEach((el, i) => {
      if (origIconStrokes[i]) el.setAttribute("stroke", origIconStrokes[i]!);
      else el.removeAttribute("stroke");
      el.removeAttribute("stroke-width");
    });

    const link = document.createElement("a");
    link.download = `${filename}.png`;
    link.href = dataUrl;
    link.click();
  }, [filename]);

  const downloadExcel = useCallback(async () => {
    if (!exportData) return;
    if (exportData.chartSpec) {
      await exportChartExcel(
        filename,
        exportData.columns,
        exportData.rows,
        exportData.sheetName ?? "Sheet1",
        exportData.chartSpec,
      );
    } else {
      await exportToExcel(
        `${filename}.xlsx`,
        exportData.columns,
        exportData.rows,
        exportData.sheetName,
      );
    }
  }, [filename, exportData]);

  const handleAction = useCallback(async (action: "png" | "excel" | "both") => {
    if (downloading) return;
    setDownloading(true);
    setDropdownOpen(false);
    try {
      if (action === "png") await downloadPng();
      else if (action === "excel") await downloadExcel();
      else {
        await downloadPng();
        await downloadExcel();
      }
    } catch (err) {
      console.error("Download failed:", err);
    } finally {
      setDownloading(false);
    }
  }, [downloading, downloadPng, downloadExcel]);

  // Data-only mode: simple Excel download button, no chartRef wrapper
  if (dataOnly && exportData) {
    return (
      <Card>
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
          <button
            onClick={() => handleAction("excel")}
            disabled={downloading}
            className="text-xs text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded border border-border hover:bg-accent disabled:opacity-50"
          >
            {downloading ? "Saving..." : "Download Excel"}
          </button>
        </CardHeader>
        <CardContent>
          {children}
        </CardContent>
      </Card>
    );
  }

  // If no exportData, keep the simple PNG-only button
  if (!exportData) {
    return (
      <Card>
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
          <button
            onClick={() => handleAction("png")}
            disabled={downloading}
            className="text-xs text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded border border-border hover:bg-accent disabled:opacity-50"
          >
            {downloading ? "Saving..." : "Download PNG"}
          </button>
        </CardHeader>
        <CardContent>
          <div ref={chartRef}>
            {children}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-2 flex flex-row items-center justify-between">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
        <div ref={dropdownRef} className="relative">
          <button
            onClick={() => setDropdownOpen((v) => !v)}
            disabled={downloading}
            className="text-xs text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded border border-border hover:bg-accent disabled:opacity-50 flex items-center gap-1"
          >
            {downloading ? "Saving..." : "Download"}
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 4L5 6.5L7.5 4" />
            </svg>
          </button>
          {dropdownOpen && (
            <div className="absolute right-0 top-full mt-1 z-50 bg-zinc-900 border border-zinc-700 rounded-md shadow-lg py-1 min-w-[140px]">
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
      </CardHeader>
      <CardContent>
        <div ref={chartRef}>
          {children}
        </div>
      </CardContent>
    </Card>
  );
}
