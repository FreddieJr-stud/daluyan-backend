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
import { exportOffTelemetry } from "@/lib/api";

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

export function OffDataExportDialog({ open, onOpenChange, dateFilter }: Props) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(DEFAULT_FIELDS));
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const { loading, toolbar, grid } = FieldSelectGrid({ open, selected, onSelectedChange: setSelected });

  const handleExport = useCallback(async () => {
    if (selected.size === 0) return;
    setExporting(true);
    setExportError(null);
    try {
      await exportOffTelemetry(dateFilter, Array.from(selected));
      onOpenChange(false);
    } catch (err) {
      console.error("Off-data export failed:", err);
      setExportError(String(err));
    } finally {
      setExporting(false);
    }
  }, [selected, dateFilter, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Export Off Data</DialogTitle>
          <DialogDescription>
            Select raw vessel fields to include in the off-data Excel export. All rows will be exported as a flat list with bordered cells.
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
