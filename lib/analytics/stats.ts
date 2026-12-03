import { mulberry32, seedFrom } from "@/lib/analytics/random";

/**
 * Small, deterministic statistics for comparing content: medians and
 * quartiles, a seeded bootstrap confidence interval, Mann–Whitney on log
 * lift, empirical Bayes shrinkage, and plain-language confidence labels.
 * Results always read as "correlation, not cause": these compare what was
 * posted, not what would have happened otherwise.
 */

/** Fewer items than this and nothing is claimed ("Not enough data"). */
export const MIN_ITEMS = 5;

export type Confidence = "strong" | "suggestive" | "inconclusive" | "not_enough_data";

const finite = (values: readonly number[]) => values.filter((value) => Number.isFinite(value));
const ascending = (values: readonly number[]) => [...finite(values)].sort((a, b) => a - b);

/** The q-th quantile with linear interpolation between order statistics (R's type 7). */
export function quantile(values: readonly number[], q: number): number | null {
  const sorted = ascending(values);
  if (sorted.length === 0) return null;
  const position = (sorted.length - 1) * Math.min(Math.max(q, 0), 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (position - lower);
}

export const median = (values: readonly number[]) => quantile(values, 0.5);

export function iqr(values: readonly number[]): { q1: number; q3: number } | null {
  const q1 = quantile(values, 0.25);
  const q3 = quantile(values, 0.75);
  return q1 === null || q3 === null ? null : { q1, q3 };
}

export function mean(values: readonly number[]): number | null {
  const kept = finite(values);
  return kept.length ? kept.reduce((sum, value) => sum + value, 0) / kept.length : null;
}

/**
 * A seed from the values themselves, sorted and rounded, so the same data
 * gives the same interval whatever order the rows came in.
 */
export function seedOf(values: readonly number[], salt = ""): number {
  return seedFrom(`${salt}|${ascending(values).map((value) => value.toPrecision(10)).join(",")}`);
}

/**
 * A percentile bootstrap interval for the median (90% unless told), from
 * `rounds` resamples drawn with a generator seeded from the data.
 */
export function bootstrapInterval(
  values: readonly number[],
  { level = 0.9, rounds = 2000, salt = "" }: { level?: number; rounds?: number; salt?: string } = {},
): { low: number; high: number } | null {
  const data = ascending(values);
  if (data.length < 2) return null;
  const random = mulberry32(seedOf(data, salt));
  const n = data.length;
  // Each resample is kept as how often each (sorted) value was drawn, so its
  // median is a walk over the counts rather than a sort: the same draws and
  // the same result as sorting, in linear time.
  const counts = new Uint32Array(n);
  const lower = Math.floor((n - 1) / 2);
  const upper = Math.ceil((n - 1) / 2);
  const medians: number[] = [];
  for (let round = 0; round < rounds; round++) {
    counts.fill(0);
    for (let i = 0; i < n; i++) counts[Math.floor(random() * n)]!++;
    let seen = 0;
    let low = NaN;
    for (let index = 0; index < n; index++) {
      seen += counts[index]!;
      if (Number.isNaN(low) && seen > lower) low = data[index]!;
      if (seen > upper) {
        medians.push((low + data[index]!) / 2);
        break;
      }
    }
  }
  const tail = (1 - level) / 2;
  return { low: quantile(medians, tail)!, high: quantile(medians, 1 - tail)! };
}

/** The standard normal distribution function (Hart / West's double-precision algorithm, error below 1e-14). */
export function normalCdf(z: number): number {
  const x = Math.abs(z);
  let p: number;
  if (x > 37) {
    p = 0;
  } else {
    const e = Math.exp((-x * x) / 2);
    if (x < 7.07106781186547) {
      let n = 3.52624965998911e-2 * x + 0.700383064443688;
      n = n * x + 6.37396220353165;
      n = n * x + 33.912866078383;
      n = n * x + 112.079291497871;
      n = n * x + 221.213596169931;
      n = n * x + 220.206867912376;
      let d = 8.83883476483184e-2 * x + 1.75566716318264;
      d = d * x + 16.064177579207;
      d = d * x + 86.7807322029461;
      d = d * x + 296.564248779674;
      d = d * x + 637.333633378831;
      d = d * x + 793.826512519948;
      d = d * x + 440.413735824752;
      p = (e * n) / d;
    } else {
      let d = x + 0.65;
      d = x + 4 / d;
      d = x + 3 / d;
      d = x + 2 / d;
      d = x + 1 / d;
      p = e / d / 2.506628274631;
    }
  }
  return z > 0 ? 1 - p : p;
}

/**
 * Mann–Whitney U test (two-sided), with the normal approximation, tie
 * correction and continuity correction, as R's wilcox.test(exact = FALSE).
 * Run on log lift, it asks whether one group's results tend to be higher.
 */
export function mannWhitney(a: readonly number[], b: readonly number[]): { u: number; z: number; p: number } | null {
  const x = finite(a);
  const y = finite(b);
  if (x.length === 0 || y.length === 0) return null;
  const all = [...x.map((value) => ({ value, group: 0 })), ...y.map((value) => ({ value, group: 1 }))].sort((p, q) => p.value - q.value);
  const ranks = new Array<number>(all.length);
  let tieTerm = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j + 1 < all.length && all[j + 1]!.value === all[i]!.value) j++;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[k] = rank;
    const ties = j - i + 1;
    tieTerm += ties ** 3 - ties;
    i = j + 1;
  }
  const rankSum = all.reduce((sum, entry, index) => (entry.group === 0 ? sum + ranks[index]! : sum), 0);
  const n1 = x.length;
  const n2 = y.length;
  const u = rankSum - (n1 * (n1 + 1)) / 2;
  const expected = (n1 * n2) / 2;
  const n = n1 + n2;
  const variance = (n1 * n2 / 12) * (n + 1 - tieTerm / (n * (n - 1)));
  if (variance <= 0) return { u, z: 0, p: 1 };
  const difference = u - expected;
  const corrected = difference === 0 ? 0 : difference - Math.sign(difference) * 0.5;
  const z = corrected / Math.sqrt(variance);
  return { u, z, p: Math.min(1, 2 * normalCdf(-Math.abs(z))) };
}

/**
 * Empirical Bayes shrinkage of a group's mean log lift towards the overall
 * mean, as if `k` average items were added: thin groups move most.
 */
export function shrink(logValues: readonly number[], priorMean: number, k = 5): number {
  const kept = finite(logValues);
  return (kept.reduce((sum, value) => sum + value, 0) + k * priorMean) / (kept.length + k);
}

/**
 * How sure a comparison is. Strong: at least 8 items, a small p-value and an
 * interval clear of 1. Suggestive: p below 0.1 or an interval clear of 1.
 * Otherwise inconclusive; under 5 items, not enough data.
 */
export function confidenceLabel(input: { n: number; p: number | null; low: number | null; high: number | null }): Confidence {
  if (input.n < MIN_ITEMS) return "not_enough_data";
  const clear = input.low !== null && input.high !== null && (input.low > 1 || input.high < 1);
  if (input.n >= 8 && input.p !== null && input.p < 0.01 && clear) return "strong";
  if ((input.p !== null && input.p < 0.1) || clear) return "suggestive";
  return "inconclusive";
}

/**
 * How sure a comparison of two groups is, from the smaller group's size and
 * the Mann–Whitney p-value: strong at 8 items or more and p below 0.01,
 * suggestive below 0.1, otherwise inconclusive; under 5 items, not enough data.
 */
export function comparisonLabel(n: number, p: number | null): Confidence {
  if (n < MIN_ITEMS || p === null) return "not_enough_data";
  if (n >= 8 && p < 0.01) return "strong";
  if (p < 0.1) return "suggestive";
  return "inconclusive";
}
