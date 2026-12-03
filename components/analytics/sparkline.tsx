/**
 * A small line of an item's views over the days it was read. Plain SVG: it is
 * drawn once and never animates. The sentence beside it carries the numbers.
 */
export function Sparkline({ points, label }: { points: { day: string; views: number }[]; label: string }) {
  const width = 240;
  const height = 48;
  if (points.length < 2) return null;
  const max = Math.max(...points.map((point) => point.views), 1);
  const step = width / (points.length - 1);
  const path = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${(index * step).toFixed(1)},${(height - 4 - (point.views / max) * (height - 8)).toFixed(1)}`)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-12 w-full max-w-60 text-chart-1" role="img" aria-label={label} data-testid="sparkline">
      <path d={path} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
