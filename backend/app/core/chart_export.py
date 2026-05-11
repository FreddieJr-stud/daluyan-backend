"""Generic Excel chart builder — data table + native editable chart."""

from __future__ import annotations

from io import BytesIO
from typing import Any

import openpyxl
from openpyxl.chart import BarChart, LineChart, AreaChart, Reference, Series
from openpyxl.styles import PatternFill, Font, Alignment
from openpyxl.utils import get_column_letter
from pydantic import BaseModel


# --- Pydantic schemas ---

class ChartSeriesSpec(BaseModel):
    key: str
    label: str
    color: str  # hex without '#', e.g. "3B82F6"


class ChartSpec(BaseModel):
    type: str          # "bar" | "line" | "area"
    style: str = "grouped"  # "grouped" | "stacked"
    title: str = ""
    categories_key: str
    series: list[ChartSeriesSpec]
    y_axis_title: str = ""
    x_axis_title: str = ""


class ExportColumnSpec(BaseModel):
    header: str
    key: str
    width: int = 15


class ChartExcelRequest(BaseModel):
    filename: str = "export"
    sheet_name: str = "Sheet1"
    columns: list[ExportColumnSpec]
    rows: list[dict[str, Any]]
    chart_spec: ChartSpec


# --- Constants ---
CHART_WIDTH = 25
CHART_HEIGHT = 15
CHART_GAP_COLS = 2


def build_chart_excel(req: ChartExcelRequest) -> BytesIO:
    """Build Excel workbook with data table + native chart."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = req.sheet_name[:31]

    # 1. Write styled header row
    header_fill = PatternFill(start_color="4EA72E", end_color="4EA72E", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    col_key_to_idx: dict[str, int] = {}

    for col_idx, col in enumerate(req.columns, 1):
        cell = ws.cell(row=1, column=col_idx, value=col.header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center")
        ws.column_dimensions[get_column_letter(col_idx)].width = col.width
        col_key_to_idx[col.key] = col_idx

    # 2. Write data rows
    for row_idx, row_data in enumerate(req.rows, 2):
        for col in req.columns:
            val = row_data.get(col.key)
            cell = ws.cell(row=row_idx, column=col_key_to_idx[col.key], value=val)
            if isinstance(val, float):
                cell.number_format = "0.00"

    n_rows = len(req.rows)
    n_cols = len(req.columns)
    spec = req.chart_spec

    # 3. Build chart object
    if spec.type == "bar":
        chart = BarChart()
        chart.type = "col"
        chart.grouping = "stacked" if spec.style == "stacked" else "clustered"
    elif spec.type == "line":
        chart = LineChart()
    elif spec.type == "area":
        chart = AreaChart()
        chart.grouping = "standard"
    else:
        raise ValueError(f"Unsupported chart type: {spec.type}")

    chart.title = spec.title
    chart.width = CHART_WIDTH
    chart.height = CHART_HEIGHT

    # Plot area: push right to give y-axis title + labels room
    from openpyxl.chart.layout import Layout, ManualLayout
    chart.layout = Layout(
        manualLayout=ManualLayout(
            xMode="edge",
            yMode="edge",
            x=0.06,   # left margin for y-axis title + tick labels
            y=0.05,   # small top margin below title
            w=0.87,
            h=0.80,   # leave room at bottom for x-axis labels + legend
        )
    )

    # Legend: top-right corner, out of the way of title and data
    from openpyxl.chart.layout import Layout, ManualLayout
    chart.legend.position = "r"
    chart.legend.layout = Layout(
        manualLayout=ManualLayout(
            xMode="edge",
            yMode="edge",
            x=0.75,   # right side
            y=0.02,   # top edge
            w=0.24,
            h=0.10,
        )
    )

    # Y-axis: ensure numeric labels are visible
    chart.y_axis.delete = False
    if spec.y_axis_title:
        chart.y_axis.title = spec.y_axis_title

    # X-axis: ensure labels are visible, rotated 45 degrees for readability
    chart.x_axis.delete = False
    chart.x_axis.tickLblPos = "low"
    from openpyxl.chart.text import RichText
    from openpyxl.drawing.text import (
        Paragraph, ParagraphProperties, CharacterProperties,
        RichTextProperties,
    )
    chart.x_axis.txPr = RichText(
        bodyPr=RichTextProperties(rot=-2700000),  # -45 degrees
        p=[Paragraph(
            pPr=ParagraphProperties(
                defRPr=CharacterProperties(sz=800)
            ),
            endParaRPr=CharacterProperties(sz=800),
        )]
    )
    if spec.x_axis_title:
        chart.x_axis.title = spec.x_axis_title

    # 4. Set categories (X-axis labels)
    cat_col = col_key_to_idx.get(spec.categories_key)
    if cat_col and n_rows > 0:
        cats = Reference(ws, min_col=cat_col, min_row=2, max_row=n_rows + 1)
        chart.set_categories(cats)

    # 5. Add each data series
    for s in spec.series:
        s_col = col_key_to_idx.get(s.key)
        if s_col is None:
            continue
        data_ref = Reference(ws, min_col=s_col, min_row=1, max_row=n_rows + 1)
        series_obj = Series(data_ref, title=s.label)
        if spec.type == "line":
            # Line charts: color the line, no area fill
            series_obj.graphicalProperties.line.solidFill = s.color
            series_obj.graphicalProperties.line.width = 20000  # ~2pt
            series_obj.graphicalProperties.noFill = True
        else:
            # Bar/area charts: fill the shape with color
            series_obj.graphicalProperties.solidFill = s.color
        chart.append(series_obj)

    # 6. Auto-skip X-axis labels for large datasets
    if n_rows > 30:
        chart.x_axis.tickLblSkip = max(1, n_rows // 20)
        chart.x_axis.tickMarkSkip = max(1, n_rows // 20)

    # 7. Anchor chart to the right of data
    anchor_col = get_column_letter(n_cols + 1 + CHART_GAP_COLS)
    ws.add_chart(chart, f"{anchor_col}1")

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf
