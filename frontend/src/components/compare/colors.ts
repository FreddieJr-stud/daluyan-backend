/** 10-color palette for date assignment in comparison charts. */
const DATE_PALETTE = [
  "#3b82f6", "#ef4444", "#a855f7", "#f59e0b", "#06b6d4",
  "#ec4899", "#84cc16", "#f97316", "#6366f1", "#14b8a6",
];

export function buildDateColorMap(dates: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  dates.forEach((d, i) => {
    map[d] = DATE_PALETTE[i % DATE_PALETTE.length];
  });
  return map;
}
