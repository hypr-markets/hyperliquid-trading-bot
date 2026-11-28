import {
  INTERVAL_MS,
  MIN_ORDER_USD,
  price as fmtPrice,
  stateOf,
  usd,
  type Candle,
  type CandleInterval,
  type MarketData,
  type OrderIntent,
  type Position,
  type Strategy,
  type StrategyContext,
  type StrategyStatus,
} from "@hypr/core";
import { donchian, ema, rsi } from "./indicators.ts";

export type Preset = "ema-cross" | "rsi" | "breakout" | "dca";
export type BotInterval = "5m" | "15m" | "1h" | "4h" | "1d";
export type Direction = "both" | "long" | "short";

export interface BotConfig {
  coin: string;
  preset: Preset;
  interval: BotInterval;
  /** "both" = long and short, "long" = long only (a sell signal closes the long), "short" = short only. */
  direction: Direction;
  /** Value of each trade in USDC (position size, not margin). Margin used = orderUsd / leverage. */
  orderUsd: number;
  leverage: number;
  /** Stop-loss distance from the average entry, in %. 0 = off. Kept on Hyperliquid as a trigger order. */
  stopLossPct: number;
  /** Take-profit distance from the average entry, in %. 0 = off. Kept on Hyperliquid as a trigger order. */
  takeProfitPct: number;
  fastLength: number;
  slowLength: number;
  rsiLength: number;
  oversold: number;
  overbought: number;
  channelLength: number;
  /** DCA only: hours between buys. */
  dcaEveryHours: number;
}

export type Signal = "long" | "short" | null;

export const PRESET_NAMES: Record<Preset, string> = {
  "ema-cross": "EMA cross",
  rsi: "RSI",
  breakout: "Breakout",
  dca: "DCA",
};

interface SignalRow {
  /** Close time of the candle that gave the signal (or the time of a DCA buy / exchange close). */
  time: number;
  signal: string;
  action: string;
}

interface Protection {
  /** Position the trigger orders were placed for. */
  size: number;
  entryPx: number;
  slOid: number | null;
  tpOid: number | null;
  slPx: number | null;
  tpPx: number | null;
}

interface BotState {
  /** Open time of the newest closed candle already acted on. 0 = not looked yet. */
  lastCandleT: number;
  lastPrice: number;
  /** Latest indicator values on closed candles, for the dashboard. */
  ind: Record<string, number | null>;
  /** What the indicators say right now, in words. */
  reading: string;
  /** Signed position size seen at the end of the last tick. */
  lastPos: number;
  lastEntry: number;
  prot: Protection | null;
  signals: SignalRow[];
  nextDcaAt: number;
  dcaBuys: number;
  rounds: number;
}

/** Candles of history each preset needs (EMAs and Wilder RSI need extra history to settle). */
export function lookback(c: BotConfig): number {
  if (c.preset === "ema-cross") return Math.max(c.fastLength, c.slowLength) * 3 + 10;
  if (c.preset === "rsi") return c.rsiLength * 4 + 10;
  if (c.preset === "breakout") return c.channelLength + 5;
  return 0;
}

/** Drops the candle that is still forming: the last one returned, and any whose period has not ended yet. */
export function closedCandles(candles: Candle[], interval: CandleInterval, now: number): Candle[] {
  const ms = INTERVAL_MS[interval];
  return candles.slice(0, -1).filter((k) => k.t + ms <= now);
}

/**
 * Signals and indicator values for every closed candle. `signals[i]` is the signal that candle i gave when it
 * closed (a crossover between candle i - 1 and candle i), or null.
 */
export function evaluate(c: BotConfig, candles: Candle[]): { signals: Signal[]; ind: Record<string, number | null>; reading: string } {
  const closes = candles.map((k) => k.close);
  const n = candles.length;
  const signals: Signal[] = candles.map(() => null);
  const last = n - 1;
  if (c.preset === "ema-cross") {
    const f = ema(closes, c.fastLength);
    const s = ema(closes, c.slowLength);
    for (let i = 1; i < n; i++) {
      const [f0, s0, f1, s1] = [f[i - 1], s[i - 1], f[i], s[i]];
      if (f0 == null || s0 == null || f1 == null || s1 == null) continue;
      if (f0 <= s0 && f1 > s1) signals[i] = "long";
      else if (f0 >= s0 && f1 < s1) signals[i] = "short";
    }
    const fv = f[last] ?? null;
    const sv = s[last] ?? null;
    const reading = fv == null || sv == null ? "Collecting candles" : fv > sv ? "Bullish: fast EMA above slow" : fv < sv ? "Bearish: fast EMA below slow" : "Neutral: EMAs equal";
    return { signals, ind: { [`EMA ${c.fastLength}`]: fv, [`EMA ${c.slowLength}`]: sv }, reading };
  }
  if (c.preset === "rsi") {
    const r = rsi(closes, c.rsiLength);
    for (let i = 1; i < n; i++) {
      const [r0, r1] = [r[i - 1], r[i]];
      if (r0 == null || r1 == null) continue;
      if (r0 < c.oversold && r1 >= c.oversold) signals[i] = "long";
      else if (r0 > c.overbought && r1 <= c.overbought) signals[i] = "short";
    }
    const v = r[last] ?? null;
    const reading = v == null ? "Collecting candles" : v < c.oversold ? "Oversold: waiting for RSI to turn up" : v > c.overbought ? "Overbought: waiting for RSI to turn down" : "Neutral";
    return { signals, ind: { [`RSI ${c.rsiLength}`]: v }, reading };
  }
  if (c.preset === "breakout") {
    const ch = donchian(
      candles.map((k) => k.high),
      candles.map((k) => k.low),
      c.channelLength,
    );
    for (let i = 1; i < n; i++) {
      const up = ch.upper[i - 1];
      const lo = ch.lower[i - 1];
      if (up == null || lo == null) continue;
      if (closes[i]! > up) signals[i] = "long";
      else if (closes[i]! < lo) signals[i] = "short";
    }
    // The channel the next close is compared with: the last N closed candles.
    const up = ch.upper[last] ?? null;
    const lo = ch.lower[last] ?? null;
    const reading = up == null || lo == null ? "Collecting candles" : "Inside the channel: waiting for a close outside it";
    return { signals, ind: { [`${c.channelLength}-candle high`]: up, [`${c.channelLength}-candle low`]: lo }, reading };
  }
  return { signals, ind: {}, reading: "" };
}

export function describePreset(c: BotConfig, label: string): string {
  const candles = `${c.interval} candles`;
  if (c.preset === "ema-cross") return `EMA ${c.fastLength}/${c.slowLength} cross on ${label}, ${candles}`;
  if (c.preset === "rsi") return `RSI ${c.rsiLength} (${c.oversold}/${c.overbought}) on ${label}, ${candles}`;
  if (c.preset === "breakout") return `${c.channelLength}-candle breakout on ${label}, ${candles}`;
  const every = c.dcaEveryHours === 1 ? "every hour" : `every ${c.dcaEveryHours} hours`;
  return `Buy ${usd(c.orderUsd, 0)} of ${label} ${every}${c.takeProfitPct > 0 ? `, take profit at +${c.takeProfitPct}% on the average entry` : ""}`;
}

export async function validateBot(c: BotConfig, market: MarketData): Promise<string[]> {
  const p: string[] = [];
  const m = market.get(c.coin);
  if (!m) return ["Choose a market."];
  if (m.kind !== "perp") return ["Choose a perp market (for example ETH-PERP)."];
  const max = m.maxLeverage ?? 1;
  if (!(c.leverage >= 1 && c.leverage <= max)) p.push(`Leverage on ${m.label} must be between 1 and ${max}.`);
  if (!(c.orderUsd > 0)) p.push("Enter the order size in USDC.");
  else if (c.orderUsd < MIN_ORDER_USD * 1.1) p.push(`Each order must be worth more than Hyperliquid's $${MIN_ORDER_USD} minimum. Use at least $${Math.ceil(MIN_ORDER_USD * 1.1)}.`);
  else {
    try {
      const px = await market.mid(c.coin);
      if (market.roundSize(c.coin, c.orderUsd / px) * px < MIN_ORDER_USD) p.push(`$${c.orderUsd} buys too little ${m.base} after rounding. Use a larger order size.`);
    } catch {
      /* no price yet: checked again when orders are sent */
    }
  }
  if (!(c.stopLossPct >= 0 && c.stopLossPct < 100)) p.push("The stop-loss must be between 0 (off) and 99%.");
  else if (c.stopLossPct > 0 && c.leverage >= 1 && c.stopLossPct >= 100 / c.leverage) {
    p.push(`A ${c.stopLossPct}% stop-loss is past the point where ${c.leverage}× leverage gets liquidated (about ${(100 / c.leverage).toFixed(1)}% or less). Use a tighter stop or less leverage.`);
  }
  if (!(c.takeProfitPct >= 0 && c.takeProfitPct <= 1000)) p.push("The take-profit must be between 0 (off) and 1000%.");
  if (c.preset === "ema-cross") {
    if (!(Number.isInteger(c.fastLength) && c.fastLength >= 2 && c.fastLength <= 200)) p.push("The fast EMA length must be a whole number from 2 to 200.");
    if (!(Number.isInteger(c.slowLength) && c.slowLength >= 3 && c.slowLength <= 400)) p.push("The slow EMA length must be a whole number from 3 to 400.");
    if (c.fastLength >= c.slowLength) p.push("The fast EMA must be shorter than the slow EMA.");
  } else if (c.preset === "rsi") {
    if (!(Number.isInteger(c.rsiLength) && c.rsiLength >= 2 && c.rsiLength <= 100)) p.push("The RSI length must be a whole number from 2 to 100.");
    if (!(c.oversold > 0 && c.overbought < 100 && c.oversold < c.overbought)) p.push("Oversold must be below overbought, both between 0 and 100.");
  } else if (c.preset === "breakout") {
    if (!(Number.isInteger(c.channelLength) && c.channelLength >= 2 && c.channelLength <= 500)) p.push("The channel length must be a whole number from 2 to 500 candles.");
  } else if (c.preset === "dca") {
    if (!(c.dcaEveryHours >= 0.25 && c.dcaEveryHours <= 24 * 30)) p.push("Buy every 0.25 to 720 hours.");
    if (c.direction === "short") p.push("DCA only buys. Choose \"Long and short\" or \"Long only\".");
  }
  return p;
}

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

export class TradingBotStrategy implements Strategy<BotConfig> {
  private st(ctx: StrategyContext) {
    return stateOf<BotState>(ctx, () => ({
      lastCandleT: 0,
      lastPrice: 0,
      ind: {},
      reading: "",
      lastPos: 0,
      lastEntry: 0,
      prot: null,
      signals: [],
      nextDcaAt: 0,
      dcaBuys: 0,
      rounds: 0,
    }));
  }

  async start(ctx: StrategyContext, c: BotConfig): Promise<void> {
    const s = this.st(ctx);
    const m = ctx.market.require(c.coin);
    await ctx.ex.setLeverage(c.coin, c.leverage, !m.onlyIsolated);
    s.nextDcaAt = ctx.now();
    ctx.log(`Ready: ${describePreset(c, m.label)}. Signals use closed candles only.`);
  }

  async tick(ctx: StrategyContext, c: BotConfig): Promise<void> {
    const s = this.st(ctx);
    const label = ctx.market.require(c.coin).label;
    s.lastPrice = await ctx.market.mid(c.coin);
    let pos = await this.position(ctx, c);

    // 1. Did the stop-loss or take-profit close the position on Hyperliquid (maybe while the app was closed)?
    let closedBy: "sl" | "tp" | null = null;
    if (s.lastPos !== 0 && pos.size === 0) {
      closedBy = await this.whichTriggerFired(ctx, s);
      const what = closedBy === "sl" ? "Stop-loss hit" : closedBy === "tp" ? "Take-profit hit" : "Position closed";
      this.record(s, ctx.now(), what, closedBy ? "Closed on Hyperliquid" : "Closed outside the bot");
      ctx.log(`${what}: the ${label} position is closed`, closedBy === "sl" ? "warn" : "trade");
    }

    // 2. The preset decides whether to trade.
    let traded = false;
    if (c.preset === "dca") traded = await this.dca(ctx, c, s, pos, closedBy);
    else traded = await this.signalTick(ctx, c, s, pos);
    if (traded) pos = await this.position(ctx, c);

    // 3. Keep the stop-loss and take-profit matched to the position.
    await this.syncProtection(ctx, c, s, pos);
    s.lastPos = pos.size;
    s.lastEntry = pos.entryPx;
  }

  private async position(ctx: StrategyContext, c: BotConfig): Promise<{ size: number; entryPx: number }> {
    const p: Position | undefined = (await ctx.ex.account()).positions.find((x) => x.coin === c.coin);
    // Less than half the smallest size step is rounding dust (it cannot be traded): treat it as flat.
    const decimals = ctx.market.require(c.coin).szDecimals;
    if (!p || Math.abs(p.size) < 0.5 * 10 ** -decimals) return { size: 0, entryPx: 0 };
    // Hyperliquid sizes are whole lots; round off float noise from adding sizes together.
    return { size: Number(p.size.toFixed(decimals)), entryPx: p.entryPx };
  }

  private async whichTriggerFired(ctx: StrategyContext, s: BotState): Promise<"sl" | "tp" | null> {
    if (!s.prot) return null;
    const open = new Set((await ctx.ex.openOrders()).map((o) => o.oid));
    const slGone = s.prot.slOid != null && !open.has(s.prot.slOid);
    const tpGone = s.prot.tpOid != null && !open.has(s.prot.tpOid);
    if (slGone && !tpGone) return "sl";
    if (tpGone && !slGone) return "tp";
    if (slGone && tpGone) {
      // Both gone (the other one was cancelled outside the bot): look at what filled.
      const fills = await ctx.ex.fills(ctx.now() - 7 * 86_400_000);
      const ids = new Set(fills.map((f) => f.oid));
      if (s.prot.tpOid != null && ids.has(s.prot.tpOid)) return "tp";
      if (s.prot.slOid != null && ids.has(s.prot.slOid)) return "sl";
    }
    return null;
  }

  private record(s: BotState, time: number, signal: string, action: string) {
    s.signals.push({ time, signal, action });
    if (s.signals.length > 50) s.signals.splice(0, s.signals.length - 50);
  }

  /** Signal presets: read closed candles, act once on each new signal. */
  private async signalTick(ctx: StrategyContext, c: BotConfig, s: BotState, pos: { size: number }): Promise<boolean> {
    const all = await ctx.market.candles(c.coin, c.interval, lookback(c) + 2);
    const closed = closedCandles(all, c.interval, ctx.now());
    if (!closed.length) return false;
    const ev = evaluate(c, closed);
    s.ind = ev.ind;
    s.reading = ev.reading;
    const newest = closed[closed.length - 1]!;
    if (newest.t <= s.lastCandleT) return false;
    const first = s.lastCandleT === 0;
    // The latest signal among the candles that closed since the last look (more than one if the app was closed).
    let signal: Signal = null;
    let at = newest.t;
    if (!first) {
      for (let i = 0; i < closed.length; i++) {
        if (closed[i]!.t > s.lastCandleT && ev.signals[i]) {
          signal = ev.signals[i]!;
          at = closed[i]!.t;
        }
      }
    }
    s.lastCandleT = newest.t;
    if (first) {
      ctx.log(`Watching ${c.interval} candles. ${ev.reading}. The bot trades on the next signal.`);
      return false;
    }
    if (!signal) return false;
    return this.act(ctx, c, s, pos, signal, at + INTERVAL_MS[c.interval]);
  }

  /** Turns a signal into orders, following the direction setting. */
  private async act(ctx: StrategyContext, c: BotConfig, s: BotState, pos: { size: number }, signal: "long" | "short", time: number): Promise<boolean> {
    const label = ctx.market.require(c.coin).label;
    const name = signal === "long" ? "Buy signal" : "Sell signal";
    const allowed = c.direction === "both" || c.direction === signal;
    const want: "long" | "short" | "flat" = allowed ? signal : "flat";
    const have = pos.size > 0 ? "long" : pos.size < 0 ? "short" : "flat";
    if (want === have) {
      this.record(s, time, name, have === "flat" ? `None (${c.direction === "long" ? "long only" : "short only"})` : `None (already ${have})`);
      ctx.log(`${name} on ${label}: already ${have}, nothing to do`);
      return false;
    }
    const px = s.lastPrice;
    const orders: OrderIntent[] = [];
    if (have !== "flat") {
      orders.push({ coin: c.coin, side: pos.size > 0 ? "sell" : "buy", size: Math.abs(pos.size), type: "market", reduceOnly: true, slippage: 0.01, tag: `${name.toLowerCase()}: close ${have}` });
    }
    if (want !== "flat") {
      orders.push({ coin: c.coin, side: want === "long" ? "buy" : "sell", size: ctx.market.roundSize(c.coin, c.orderUsd / px), type: "market", slippage: 0.01, tag: `${name.toLowerCase()}: open ${want}` });
    }
    // Old stop-loss / take-profit belong to the old position: remove them before it changes.
    await this.cancelProtection(ctx, c, s);
    const res = await ctx.ex.placeOrders(orders);
    const failed = res.find((r) => r.status === "rejected");
    const did = [have !== "flat" ? `closed ${have}` : "", want !== "flat" ? `opened ${want}` : ""].filter(Boolean).join(" and ");
    const action = failed && failed.status === "rejected" ? `Failed: ${failed.error}` : did.charAt(0).toUpperCase() + did.slice(1);
    this.record(s, time, name, action);
    return res.some((r) => r.status === "filled");
  }

  /** DCA: buy on a schedule; a take-profit (on Hyperliquid) closes the round and a new one starts. */
  private async dca(ctx: StrategyContext, c: BotConfig, s: BotState, pos: { size: number }, closedBy: "sl" | "tp" | null): Promise<boolean> {
    const now = ctx.now();
    const every = c.dcaEveryHours * 3_600_000;
    if (s.lastPos !== 0 && pos.size === 0) {
      s.rounds++;
      s.dcaBuys = 0;
      // After a take-profit the next round starts straight away; after a stop-loss it waits for the next buy time.
      if (closedBy === "tp") s.nextDcaAt = now;
    }
    // Backup for a take-profit trigger that is missing: close at market when the price is past it.
    if (pos.size > 0 && c.takeProfitPct > 0 && !s.prot?.tpOid && s.lastPrice >= s.lastEntry * (1 + c.takeProfitPct / 100) && s.lastEntry > 0) {
      await this.cancelProtection(ctx, c, s);
      const [r] = await ctx.ex.placeOrders([{ coin: c.coin, side: "sell", size: pos.size, type: "market", reduceOnly: true, slippage: 0.01, tag: "DCA take-profit" }]);
      if (r?.status === "filled") {
        this.record(s, now, "Take-profit", "Closed the round");
        s.rounds++;
        s.dcaBuys = 0;
        s.nextDcaAt = now;
        return true;
      }
    }
    if (now < s.nextDcaAt) return false;
    // One buy even if several were missed while the app was closed; the next one stays on the schedule.
    while (s.nextDcaAt <= now) s.nextDcaAt += every;
    const size = ctx.market.roundSize(c.coin, c.orderUsd / s.lastPrice);
    const [r] = await ctx.ex.placeOrders([{ coin: c.coin, side: "buy", size, type: "market", slippage: 0.01, tag: `DCA buy ${s.dcaBuys + 1}` }]);
    if (r?.status === "rejected") {
      this.record(s, now, "DCA buy", `Failed: ${r.error}`);
      return false;
    }
    s.dcaBuys++;
    this.record(s, now, "DCA buy", `Bought ${usd(c.orderUsd, 0)} at ${fmtPrice(s.lastPrice)}`);
    return true;
  }

  private async cancelProtection(ctx: StrategyContext, c: BotConfig, s: BotState) {
    const p = s.prot;
    s.prot = null;
    if (!p) return;
    const ids = [p.slOid, p.tpOid].filter((x): x is number => x != null);
    if (!ids.length) return;
    const open = new Set((await ctx.ex.openOrders()).map((o) => o.oid));
    const live = ids.filter((id) => open.has(id));
    if (live.length) await ctx.ex.cancelOrders(live.map((oid) => ({ coin: c.coin, oid })));
  }

  /**
   * Places the stop-loss and take-profit for the current position as trigger orders on Hyperliquid, so they work
   * while the app is closed. Replaced whenever the position size or average entry changes, or one goes missing.
   */
  private async syncProtection(ctx: StrategyContext, c: BotConfig, s: BotState, pos: { size: number; entryPx: number }) {
    const want = pos.size !== 0 && (c.stopLossPct > 0 || c.takeProfitPct > 0);
    const p = s.prot;
    if (p && want && same(p.size, pos.size) && same(p.entryPx, pos.entryPx)) {
      const open = new Set((await ctx.ex.openOrders()).map((o) => o.oid));
      const intact = (p.slOid == null || open.has(p.slOid)) && (p.tpOid == null || open.has(p.tpOid));
      if (intact) return;
    }
    await this.cancelProtection(ctx, c, s);
    if (!want) return;
    const long = pos.size > 0;
    const side = long ? "sell" : "buy";
    const size = Math.abs(pos.size);
    const orders: OrderIntent[] = [];
    const slPx = c.stopLossPct > 0 ? ctx.market.roundPrice(c.coin, pos.entryPx * (long ? 1 - c.stopLossPct / 100 : 1 + c.stopLossPct / 100)) : null;
    const tpPx = c.takeProfitPct > 0 ? ctx.market.roundPrice(c.coin, pos.entryPx * (long ? 1 + c.takeProfitPct / 100 : 1 - c.takeProfitPct / 100)) : null;
    if (slPx) orders.push({ coin: c.coin, side, size, type: "trigger", triggerPx: slPx, tpsl: "sl", reduceOnly: true, tag: "stop-loss" });
    if (tpPx) orders.push({ coin: c.coin, side, size, type: "trigger", triggerPx: tpPx, tpsl: "tp", reduceOnly: true, tag: "take-profit" });
    const res = await ctx.ex.placeOrders(orders);
    const next: Protection = { size: pos.size, entryPx: pos.entryPx, slOid: null, tpOid: null, slPx, tpPx };
    res.forEach((r) => {
      if (r.status === "rejected") return;
      if (r.intent.tpsl === "sl") next.slOid = r.oid;
      else next.tpOid = r.oid;
    });
    s.prot = next;
  }

  status(ctx: StrategyContext, c: BotConfig): StrategyStatus {
    const s = this.st(ctx);
    const m = ctx.market.get(c.coin);
    const label = m?.label ?? c.coin;
    const base = m?.base ?? c.coin;
    const posText = s.lastPos === 0 ? "Flat" : `${s.lastPos > 0 ? "Long" : "Short"} ${Math.abs(s.lastPos)} ${base} @ ${fmtPrice(s.lastEntry)}`;
    const metrics: NonNullable<StrategyStatus["metrics"]> = [{ label: "Price", value: s.lastPrice ? fmtPrice(s.lastPrice) : "-" }];
    if (c.preset === "dca") {
      metrics.push({ label: "Next buy", value: s.nextDcaAt ? fmtTime(s.nextDcaAt) : "When you press Start", hint: `${usd(c.orderUsd, 0)} every ${c.dcaEveryHours}h` });
      metrics.push({ label: "Buys this round", value: String(s.dcaBuys), hint: `${s.rounds} round${s.rounds === 1 ? "" : "s"} closed` });
    } else {
      for (const [k, v] of Object.entries(s.ind)) metrics.push({ label: k, value: v == null ? "-" : c.preset === "rsi" ? v.toFixed(1) : fmtPrice(v) });
      metrics.push({ label: "Current signal", value: s.reading || "Waiting for candles", tone: /^Bullish|^Oversold/.test(s.reading) ? "up" : /^Bearish|^Overbought/.test(s.reading) ? "down" : "neutral" });
    }
    metrics.push({ label: "Position", value: posText, tone: s.lastPos > 0 ? "up" : s.lastPos < 0 ? "down" : "neutral" });
    const prot = s.prot;
    metrics.push({
      label: "Stop-loss / take-profit",
      value: prot && s.lastPos !== 0 ? `${prot.slPx ? fmtPrice(prot.slPx) : "off"} / ${prot.tpPx ? fmtPrice(prot.tpPx) : "off"}` : c.stopLossPct || c.takeProfitPct ? `${c.stopLossPct ? `-${c.stopLossPct}%` : "off"} / ${c.takeProfitPct ? `+${c.takeProfitPct}%` : "off"}` : "Off",
      hint: "Kept on Hyperliquid, works while the app is closed",
    });
    return {
      headline: describePreset(c, label),
      metrics,
      tables: [
        {
          title: "Last 10 signals",
          columns: ["Time", "Signal", "Action"],
          rows: s.signals
            .slice(-10)
            .reverse()
            .map((r) => [fmtTime(r.time), r.signal, r.action]),
          empty: c.preset === "dca" ? "Buys show here after you start." : "Signals show here when a candle closes with one. The bot ignores signals from before it started.",
        },
      ],
      notes: [
        c.preset === "dca"
          ? "DCA buys on a timer and does not look at indicators. The stop-loss and take-profit are measured from the average entry and move after every buy."
          : "The bot acts on closed candles only: a signal counts when its candle closes, never while the candle is still forming. It trades once per signal.",
        "Stopping the bot cancels its orders, including the stop-loss and take-profit. Leave \"Close the bot's positions when it stops\" ticked, or manage the position yourself after stopping.",
      ],
    };
  }
}

function fmtTime(t: number): string {
  return new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}
