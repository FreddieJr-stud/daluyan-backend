"use client";

import { useState, useCallback } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FieldSelectGrid } from "@/components/FieldSelectGrid";
import { exportCustomTelemetry } from "@/lib/api";

const DEFAULT_FIELDS = new Set([
  "currentPositionLatitude", "currentPositionLongitude", "speedOverGround",
  "currentHeading", "batteryStateOfChargePercent", "hvBatteryCapacity",
  "motorPowerCombined", "portMotorPower", "stbdMotorPower", "trip",
  "currentBatteryPower", "vesselState", "sogValid",
  "portBatteryStateOfChargePercent", "portRpmShaft", "stbdRpmShaft",
  "portThrottleGearState", "stbdThrottleGearState",
  "headingDestination", "distanceDestination",
]);

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dateFilter: string;
}

export function TelemetryExportDialog({ open, onOpenChange, dateFilter }: Props) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(DEFAULT_FIELDS));
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const { loading, toolbar, grid } = FieldSelectGrid({ open, selected, onSelectedChange: setSelected });

  const handleExport = useCallback(async () => {
    if (selected.size === 0) return;
    setExporting(true);
    setExportError(null);
    try {
      await exportCustomTelemetry(dateFilter, Array.from(selected));
      onOpenChange(false);
    } catch (err) {
      console.error("Custom telemetry export failed:", err);
      setExportError(String(err));
    } finally {
      setExporting(false);
    }
  }, [selected, dateFilter, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Export Telemetry</DialogTitle>
          <DialogDescription>
            Select raw vessel fields to include in the Excel export. Rows will be grouped by direction and segment with color coding.
          </DialogDescription>
        </DialogHeader>
        {toolbar}
        {grid}
        {exportError && (
          <div className="text-sm text-destructive text-center">{exportError}</div>
        )}
        <DialogFooter>
          <Button onClick={handleExport} disabled={selected.size === 0 || exporting || loading}>
            {exporting ? "Exporting..." : `Export ${selected.size} fields`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
