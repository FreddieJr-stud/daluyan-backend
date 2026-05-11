"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import type { PipelineJob } from "@/lib/api";
import { FerryLoader } from "@/components/FerryLoader";

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  ingesting: "Ingesting CSV",
  fetching_weather: "Fetching Weather",
  segmenting: "Detecting Trips",
  computing_stats: "Computing Statistics",
  complete: "Complete",
  error: "Error",
};

const STATUS_COLORS: Record<string, string> = {
  pending: "secondary",
  ingesting: "default",
  fetching_weather: "default",
  segmenting: "default",
  computing_stats: "default",
  complete: "default",
  error: "destructive",
};

interface Props {
  job: PipelineJob | null;
}

export function PipelineStatus({ job }: Props) {
  if (!job) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <span>Pipeline Status</span>
          <Badge variant={STATUS_COLORS[job.status] as "default" | "secondary" | "destructive"}>
            {STATUS_LABELS[job.status] || job.status}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {job.status !== "complete" && job.status !== "error" && job.status !== "pending" && (
          <FerryLoader size="sm" />
        )}
        <Progress value={job.progress * 100} className="h-2" />

        <p className="text-sm text-muted-foreground">{job.message}</p>

        {job.error && (
          <div className="bg-destructive/10 border border-destructive/20 rounded p-3">
            <p className="text-sm text-destructive">{job.error}</p>
          </div>
        )}

        {job.results.length > 0 && (
          <div className="space-y-2">
            {job.results.map((r) => (
              <div
                key={r.filename}
                className="text-sm bg-muted/50 rounded px-3 py-2"
              >
                <div className="flex justify-between">
                  <span className="font-medium">{r.filename}</span>
                  <span
                    className={
                      r.status === "success"
                        ? "text-green-500"
                        : "text-destructive"
                    }
                  >
                    {r.status}
                  </span>
                </div>
                {r.quality_report && (
                  <div className="text-xs text-muted-foreground mt-1 grid grid-cols-2 sm:grid-cols-4 gap-x-4">
                    <span>Total: {r.quality_report.total_rows.toLocaleString()}</span>
                    <span>Vessel: {r.quality_report.vessel_rows.toLocaleString()}</span>
                    <span>Valid: {r.quality_report.valid_rows.toLocaleString()}</span>
                    <span>GPS: {r.quality_report.gps_coverage_percent.toFixed(0)}%</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
