"use client";

import { useState, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { uploadFileChunked, type FileInfo, type UploadProgress } from "@/lib/api";
import { toast } from "sonner";
import { FerryLoader } from "@/components/FerryLoader";

interface Props {
  onUploaded: (files: FileInfo[]) => void;
}

interface FileUploadState {
  name: string;
  progress: number;
  status: "uploading" | "done" | "error";
  sizeMB: number;
  error?: string;
}

export function FileUploader({ onUploaded }: Props) {
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [fileStates, setFileStates] = useState<FileUploadState[]>([]);
  const [uploadedFiles, setUploadedFiles] = useState<FileInfo[]>([]);
  const uploadedRef = useRef<FileInfo[]>([]);

  const handleFiles = useCallback(
    async (fileList: FileList) => {
      const csvFiles = Array.from(fileList).filter((f) =>
        f.name.endsWith(".csv")
      );
      if (csvFiles.length === 0) {
        toast.error("Please select CSV files");
        return;
      }

      setUploading(true);

      // Initialize per-file states
      const initialStates: FileUploadState[] = csvFiles.map((f) => ({
        name: f.name,
        progress: 0,
        status: "uploading" as const,
        sizeMB: f.size / 1024 / 1024,
      }));
      setFileStates(initialStates);

      const results: FileInfo[] = [];

      for (let idx = 0; idx < csvFiles.length; idx++) {
        const file = csvFiles[idx];
        try {
          const info = await uploadFileChunked(file, (p: UploadProgress) => {
            setFileStates((prev) =>
              prev.map((s, i) =>
                i === idx ? { ...s, progress: p.percent } : s
              )
            );
          });
          results.push(info);
          setFileStates((prev) =>
            prev.map((s, i) =>
              i === idx ? { ...s, progress: 100, status: "done" } : s
            )
          );
          toast.success(`Uploaded ${file.name}`);
        } catch (err) {
          setFileStates((prev) =>
            prev.map((s, i) =>
              i === idx
                ? { ...s, status: "error", error: String(err) }
                : s
            )
          );
          toast.error(`Failed to upload ${file.name}: ${err}`);
        }
      }

      const allUploaded = [...uploadedRef.current, ...results];
      uploadedRef.current = allUploaded;
      setUploadedFiles(allUploaded);
      onUploaded(allUploaded);
      setUploading(false);
    },
    [onUploaded]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      if (!uploading) handleFiles(e.dataTransfer.files);
    },
    [handleFiles, uploading]
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Upload Raw CSV Files</CardTitle>
      </CardHeader>
      <CardContent>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!uploading) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
            uploading
              ? "border-muted-foreground/15 bg-muted/30 cursor-not-allowed"
              : dragging
                ? "border-primary bg-primary/5 cursor-pointer"
                : "border-muted-foreground/25 hover:border-primary/50 cursor-pointer"
          }`}
          onClick={() => {
            if (uploading) return;
            const input = document.createElement("input");
            input.type = "file";
            input.accept = ".csv";
            input.multiple = true;
            input.onchange = () => {
              if (input.files) handleFiles(input.files);
            };
            input.click();
          }}
        >
          {uploading ? (
            <FerryLoader size="sm" message="Uploading files..." />
          ) : (
            <>
              <p className="text-muted-foreground mb-2">
                Drag & drop CSV files here, or click to browse
              </p>
              <p className="text-xs text-muted-foreground">
                Accepts YYYYMMDD_AM.csv, YYYYMMDD_PM.csv, and _off.csv variants
              </p>
            </>
          )}
        </div>

        {/* Per-file progress bars during upload */}
        {fileStates.length > 0 && uploading && (
          <div className="mt-4 space-y-3">
            {fileStates.map((fs) => (
              <div key={fs.name} className="space-y-1">
                <div className="flex items-center justify-between text-sm">
                  <span className="truncate mr-2">{fs.name}</span>
                  <span className="text-muted-foreground whitespace-nowrap">
                    {fs.status === "error"
                      ? "Error"
                      : fs.status === "done"
                        ? "Done"
                        : `${fs.progress}%`}
                  </span>
                </div>
                <Progress
                  value={fs.progress}
                  className={`h-2 ${
                    fs.status === "error"
                      ? "[&>div]:bg-destructive"
                      : fs.status === "done"
                        ? "[&>div]:bg-green-500"
                        : ""
                  }`}
                />
              </div>
            ))}
          </div>
        )}

        {/* Completed uploads list */}
        {uploadedFiles.length > 0 && !uploading && (
          <div className="mt-4 space-y-2">
            <h4 className="text-sm font-medium">Uploaded Files</h4>
            {uploadedFiles.map((f) => (
              <div
                key={f.filename}
                className="flex items-center justify-between text-sm bg-muted/50 rounded px-3 py-2"
              >
                <span>{f.filename}</span>
                <span className="text-muted-foreground">
                  {(f.size_bytes / 1024 / 1024).toFixed(1)} MB
                </span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
