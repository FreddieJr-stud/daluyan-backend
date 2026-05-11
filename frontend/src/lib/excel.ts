import ExcelJS from "exceljs";

export interface ExportColumn {
  header: string;
  key: string;
  width?: number;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportToExcel(
  filename: string,
  columns: ExportColumn[],
  rows: Record<string, unknown>[],
  sheetName = "Sheet1",
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);

  ws.columns = columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width ?? 15,
  }));

  // Style header row
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF374151" },
  };

  for (const row of rows) {
    ws.addRow(row);
  }

  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(
    new Blob([buf], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    filename,
  );
}

export interface TelemetryGroup {
  direction: string;
  segmentId: string;
  rows: Record<string, unknown>[];
}

export async function exportTelemetryStyled(
  filename: string,
  columns: ExportColumn[],
  groups: TelemetryGroup[],
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Telemetry");

  // Prepend direction + segment columns
  const allCols: ExportColumn[] = [
    { header: "Direction", key: "_direction", width: 14 },
    { header: "Segment ID", key: "_segmentId", width: 14 },
    ...columns,
  ];

  ws.columns = allCols.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width ?? 15,
  }));

  // Style header row
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF374151" },
  };

  // Alternating colors per direction
  const dsColors = ["FFFFFFFF", "FFE8F5E9"]; // white / light green
  const usColors = ["FFFFFFFF", "FFFFF8E1"]; // white / light yellow

  let dsIdx = 0;
  let usIdx = 0;

  for (const group of groups) {
    const isDs = group.direction.toLowerCase() === "downstream";
    const colors = isDs ? dsColors : usColors;
    const colorIdx = isDs ? dsIdx++ : usIdx++;
    const fillColor = colors[colorIdx % 2];

    for (const row of group.rows) {
      const excelRow = ws.addRow({
        _direction: group.direction,
        _segmentId: group.segmentId,
        ...row,
      });
      excelRow.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: fillColor },
      };
    }
  }

  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(
    new Blob([buf], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    filename,
  );
}
