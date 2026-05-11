"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FileUploader } from "@/components/FileUploader";
import { PipelineStatus } from "@/components/PipelineStatus";
import { runPipeline, getExistingDates, type FileInfo } from "@/lib/api";
import { usePipeline } from "@/lib/hooks";
import { toast } from "sonner";

export default function UploadPage() {
  const [uploadedFiles, setUploadedFiles] = useState<FileInfo[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [overwriteDates, setOverwriteDates] = useState<string[]>([]);
  const [showOverwriteDialog, setShowOverwriteDialog] = useState(false);
  const job = usePipeline(jobId);

  const startPipeline = async () => {
    try {
      const filenames = uploadedFiles.map((f) => f.filename);
      const j = await runPipeline(filenames);
      setJobId(j.job_id);
      toast.info("Pipeline started");
    } catch (err) {
      toast.error(`Failed to start pipeline: ${err}`);
    }
  };

  const handleProcess = async () => {
    if (uploadedFiles.length === 0) {
      toast.error("Upload files first");
      return;
    }

    setChecking(true);
    try {
      // Extract dates from uploaded filenames
      const uploadDates = new Set<string>();
      for (const f of uploadedFiles) {
        if (f.date) uploadDates.add(f.date);
      }

      // Check which dates already have data
      const existingDates = await getExistingDates();
      const conflicts = existingDates.filter((d) => uploadDates.has(d));

      if (conflicts.length > 0) {
        setOverwriteDates(conflicts);
        setShowOverwriteDialog(true);
      } else {
        await startPipeline();
      }
    } catch {
      // If check fails (e.g. backend not running yet), proceed anyway
      await startPipeline();
    } finally {
      setChecking(false);
    }
  };

  const handleOverwriteConfirm = async () => {
    setShowOverwriteDialog(false);
    await startPipeline();
  };

  const handleOverwriteCancel = () => {
    setShowOverwriteDialog(false);
    setOverwriteDates([]);
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Process Data</h2>
        <p className="text-muted-foreground">
          Upload raw CSV files from the E-Ferry telemetry system
        </p>
      </div>

      <FileUploader onUploaded={setUploadedFiles} />

      {uploadedFiles.length > 0 && !jobId && (
        <Button
          onClick={handleProcess}
          size="lg"
          className="w-full"
          disabled={checking}
        >
          {checking ? "Checking..." : `Process ${uploadedFiles.length} file${uploadedFiles.length > 1 ? "s" : ""}`}
        </Button>
      )}

      <PipelineStatus job={job} />

      {job?.status === "complete" && (
        <div className="text-center space-y-2">
          <p className="text-green-500 font-medium">Processing complete!</p>
          <div className="flex items-center justify-center gap-3">
            <Button variant="outline" asChild>
              <a href="/data">View Results</a>
            </Button>
            {uploadedFiles.some((f) => f.filename.includes("_off")) && (
              <Button variant="outline" asChild>
                <a href="/charging">View Charging Data</a>
              </Button>
            )}
          </div>
        </div>
      )}

      <Dialog open={showOverwriteDialog} onOpenChange={setShowOverwriteDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Data Already Exists</DialogTitle>
            <DialogDescription>
              The following date{overwriteDates.length > 1 ? "s" : ""} already{" "}
              {overwriteDates.length > 1 ? "have" : "has"} processed data:
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1 py-2">
            {overwriteDates.map((d) => (
              <div
                key={d}
                className="font-mono text-sm bg-muted rounded px-3 py-1.5"
              >
                {d}
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            Processing will overwrite the existing data for{" "}
            {overwriteDates.length > 1 ? "these dates" : "this date"}. This
            action cannot be undone.
          </p>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={handleOverwriteCancel}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleOverwriteConfirm}>
              Overwrite
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
