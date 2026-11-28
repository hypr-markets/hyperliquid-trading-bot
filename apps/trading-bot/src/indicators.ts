/**
 * Pure indicator maths. Every function takes plain number arrays (oldest first) and returns an array of the same
 * length, with `null` where there is not enough history yet.
 */

/**
 * Exponential moving average. Seeded with the simple average of the first `length` values (the usual convention),
 * then each value moves toward the new price by 2 / (length + 1).
 */
export function ema(values: number[], length: number): (number | null)[] {
  const out: (number | null)[] = values.map(() => null);
  if (length < 1 || values.length < length) return out;
  const k = 2 / (length + 1);
  let prev = values.slice(0, length).reduce((a, b) => a + b, 0) / length;
  out[length - 1] = prev;
  for (let i = length; i < values.length; i++) {
    prev = values[i]! * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/**
 * Relative Strength Index with Wilder's smoothing (as on most charting sites). The first value appears at index
 * `length` (it needs `length` price changes). 100 when there were no losses, 50 when the price did not move at all.
 */
export function rsi(closes: number[], length: number): (number | null)[] {
  const out: (number | null)[] = closes.map(() => null);
  if (length < 1 || closes.length <= length) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= length;
  loss /= length;
  out[length] = rsiFrom(gain, loss);
  for (let i = length + 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    gain = (gain * (length - 1) + Math.max(d, 0)) / length;
    loss = (loss * (length - 1) + Math.max(-d, 0)) / length;
    out[i] = rsiFrom(gain, loss);
  }
  return out;
}

function rsiFrom(avgGain: number, avgLoss: number): number {
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

/**
 * Donchian channel: the highest high and the lowest low of the last `length` candles, including the candle at that
 * index. A breakout compares a close with the channel of the candles before it (index - 1).
 */
export function donchian(highs: number[], lows: number[], length: number): { upper: (number | null)[]; lower: (number | null)[] } {
  const upper: (number | null)[] = highs.map(() => null);
  const lower: (number | null)[] = lows.map(() => null);
  if (length < 1) return { upper, lower };
  for (let i = length - 1; i < highs.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - length + 1; j <= i; j++) {
      hi = Math.max(hi, highs[j]!);
      lo = Math.min(lo, lows[j]!);
    }
    upper[i] = hi;
    lower[i] = lo;
  }
  return { upper, lower };
}
