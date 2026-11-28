import { describe, expect, it } from "vitest";
import { BotEngine, PaperExchange, type RiskLimits } from "@hypr/core";
import { fakeInfo, withTraderData } from "../../../packages/core/test/fixtures.ts";
import { MarketData } from "../../../packages/core/src/market.ts";
import { tradingBotApp } from "../src/app.ts";
import { donchian, ema, rsi } from "../src/indicators.ts";
import { closedCandles, evaluate, validateBot, type BotConfig } from "../src/strategy.ts";

const H = 3_600_000;
const T0 = Math.floor(1_760_000_000_000 / H) * H;
const RISK: RiskLimits = { maxLossUsd: 0, maxOrderUsd: 0, maxPositionUsd: 0, closeOnStop: false };

const base: BotConfig = {
  ...tradingBotApp.defaults,
  coin: "ETH",
  preset: "ema-cross",
  interval: "1h",
  direction: "both",
  orderUsd: 500,
  leverage: 5,
  stopLossPct: 5,
  takeProfitPct: 10,
  fastLength: 3,
  slowLength: 6,
};

describe("indicators", () => {
  it("EMA is seeded with the simple average and matches a published example", () => {
    expect(ema([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3)).toEqual([null, null, 2, 3, 4, 5, 6, 7, 8, 9]);
    // StockCharts' 10-day EMA worked example.
    const px = [22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39, 22.38, 22.61, 23.36, 24.05, 23.75, 23.83, 23.95, 23.63];
    const e = ema(px, 10);
    expect(e.slice(0, 9).every((x) => x === null)).toBe(true);
    const want = [22.22, 22.21, 22.24, 22.27, 22.33, 22.52, 22.8, 22.97, 23.13, 23.28, 23.34];
    want.forEach((w, i) => expect(e[9 + i]!).toBeCloseTo(w, 1));
  });

  it("RSI uses Wilder's smoothing and matches a published example", () => {
    // StockCharts' 14-period RSI worked example.
    const px = [
      44.3389, 44.0902, 44.1497, 43.6124, 44.2779, 44.9837, 45.1053, 45.4271, 45.8452, 46.0826, 45.8931, 46.0328, 45.614, 46.282, 46.282, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439, 46.2122, 46.2522, 45.7137, 46.4516, 45.7835, 45.3528, 44.0288, 44.1783, 44.2181, 44.5672, 43.4205, 42.6628, 43.1314,
    ];
    const r = rsi(px, 14);
    expect(r.slice(0, 14).every((x) => x === null)).toBe(true);
    const want = [70.53, 66.32, 66.55, 69.41, 66.36, 57.97, 62.93, 63.26, 56.06, 62.38, 54.71, 50.42, 39.99, 41.46, 41.87, 45.46, 37.3, 33.08, 37.77];
    want.forEach((w, i) => expect(r[14 + i]!).toBeCloseTo(w, 1));
    expect(rsi([1, 2, 3, 4, 5], 3)[4]).toBe(100);
    expect(rsi([5, 5, 5, 5], 2)[3]).toBe(50);
  });

  it("Donchian channel is the highest high and lowest low of the last N candles", () => {
    const { upper, lower } = donchian([5, 7, 6, 9, 8], [1, 3, 2, 4, 6], 3);
    expect(upper).toEqual([null, null, 7, 9, 9]);
    expect(lower).toEqual([null, null, 1, 2, 2]);
  });
});

/** Hourly candles from a list of closes, plus one still-forming candle at the end. */
function candlesFrom(closes: number[]) {
  const all = [...closes, closes[closes.length - 1]!];
  return all.map((c, i) => {
    const o = i ? all[i - 1]! : c;
    return { t: T0 + i * H, o, h: Math.max(o, c) + 2, l: Math.min(o, c) - 2, c };
  });
}

async function setup(config: BotConfig, closes: number[]) {
  // withTraderData reads data.candles on every call, so replacing the array moves the market to a new candle.
  const data = { candles: candlesFrom(closes) };
  const info = withTraderData(fakeInfo(), data);
  const market = new MarketData(info, 0);
  await market.load();
  const clock = { now: T0 + closes.length * H + 60_000 };
  const paper = new PaperExchange(market, 10_000, undefined, () => clock.now);
  const engine = new BotEngine({ app: tradingBotApp, exchange: paper, market, now: () => clock.now });
  info.mids.ETH = closes[closes.length - 1]!;
  await engine.start(config, RISK);
  /** Closes the forming candle at `close`, opens a new one, moves the clock and the price, then ticks. */
  const step = async (close: number) => {
    closes.push(close);
    data.candles = candlesFrom(closes);
    clock.now = T0 + closes.length * H + 60_000;
    info.mids.ETH = close;
    await engine.tick();
  };
  const position = async () => (await paper.account()).positions.find((p) => p.coin === "ETH")?.size ?? 0;
  const triggers = async () => (await paper.openOrders()).filter((o) => o.trigger);
  return { info, market, paper, engine, clock, closes, step, position, triggers };
}

const falling = (from: number, n: number, by = 10) => Array.from({ length: n }, (_, i) => from - i * by);

/** Index of the first closed candle where the fast EMA crosses the slow one in the given direction. */
function crossIndex(closes: number[], fast: number, slow: number, up: boolean, after = 0) {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  for (let i = Math.max(1, after); i < closes.length; i++) {
    if (f[i - 1] == null || s[i - 1] == null) continue;
    if (up ? f[i - 1]! <= s[i - 1]! && f[i]! > s[i]! : f[i - 1]! >= s[i - 1]! && f[i]! < s[i]!) return i;
  }
  return -1;
}

describe("closed candles only", () => {
  it("drops the forming candle and signals once per candle", () => {
    const k = candlesFrom([1, 2, 3]).map((x) => ({ t: x.t, open: x.o, high: x.h, low: x.l, close: x.c, volume: 0 }));
    expect(closedCandles(k, "1h", T0 + 3 * H + 1)).toHaveLength(3);
    // If the clock says the last "closed" one is still forming, it is dropped too.
    expect(closedCandles(k, "1h", T0 + 3 * H - 1)).toHaveLength(2);
    const j = candlesFrom([1, 2, 10]).slice(0, 3).map((x) => ({ t: x.t, open: x.o, high: x.h, low: x.l, close: x.c, volume: 0 }));
    const ev = evaluate({ ...base, preset: "breakout", channelLength: 2 }, j);
    expect(ev.signals).toEqual([null, null, "long"]);
  });
});

describe("EMA cross on practice money", () => {
  it("waits for a fresh cross, goes long, then flips short, keeping stop-loss and take-profit on the exchange", async () => {
    const t = await setup(base, falling(4300, 30));
    await t.engine.tick();
    expect(await t.position()).toBe(0); // fast is below slow, but that is an old state: no trade at start

    let entered = -1;
    for (let i = 0; i < 20 && entered < 0; i++) {
      await t.step(t.closes[t.closes.length - 1]! + 15);
      if ((await t.position()) > 0) entered = t.closes.length - 1;
    }
    expect(entered).toBe(crossIndex(t.closes, 3, 6, true));
    const long = await t.position();
    expect(long).toBeCloseTo(500 / t.info.mids.ETH!, 3);

    const acct = await t.paper.account();
    const entry = acct.positions[0]!.entryPx;
    let trig = await t.triggers();
    expect(trig).toHaveLength(2);
    expect(trig.every((o) => o.side === "sell" && o.reduceOnly)).toBe(true);
    expect(trig.find((o) => o.trigger!.tpsl === "sl")!.trigger!.px).toBeCloseTo(entry * 0.95, 0);
    expect(trig.find((o) => o.trigger!.tpsl === "tp")!.trigger!.px).toBeCloseTo(entry * 1.1, 0);
    const oldIds = trig.map((o) => o.oid);

    // Ticking again on the same candle does nothing more.
    const fillsBefore = (await t.paper.fills(0)).length;
    await t.engine.tick();
    expect((await t.paper.fills(0)).length).toBe(fillsBefore);

    let flipped = -1;
    for (let i = 0; i < 20 && flipped < 0; i++) {
      await t.step(t.closes[t.closes.length - 1]! - 15);
      if ((await t.position()) < 0) flipped = t.closes.length - 1;
    }
    expect(flipped).toBe(crossIndex(t.closes, 3, 6, false, entered + 1));
    trig = await t.triggers();
    expect(trig).toHaveLength(2);
    expect(trig.some((o) => oldIds.includes(o.oid))).toBe(false);
    expect(trig.every((o) => o.side === "buy" && o.reduceOnly)).toBe(true);
    const shortEntry = (await t.paper.account()).positions[0]!.entryPx;
    expect(trig.find((o) => o.trigger!.tpsl === "sl")!.trigger!.px).toBeCloseTo(shortEntry * 1.05, 0);

    const st = t.engine.status().strategy;
    expect(st.headline).toBe("EMA 3/6 cross on ETH-PERP, 1h candles");
    expect(st.metrics!.find((m) => m.label === "Position")!.value).toMatch(/^Short/);
    expect(st.metrics!.find((m) => m.label === "Current signal")!.value).toMatch(/^Bearish/);
    const rows = st.tables![0]!.rows;
    expect(rows[0]![1]).toBe("Sell signal");
    expect(rows[0]![2]).toBe("Closed long and opened short");
    expect(rows[1]![2]).toBe("Opened long");
  });

  it("long only never shorts: a sell signal just closes the long", async () => {
    const t = await setup({ ...base, direction: "long" }, falling(4300, 30));
    await t.engine.tick();
    let min = 0;
    let max = 0;
    for (let i = 0; i < 8; i++) {
      await t.step(t.closes[t.closes.length - 1]! + 15);
      max = Math.max(max, await t.position());
    }
    for (let i = 0; i < 12; i++) {
      await t.step(t.closes[t.closes.length - 1]! - 15);
      min = Math.min(min, await t.position());
    }
    expect(max).toBeGreaterThan(0);
    expect(min).toBe(0);
    expect(await t.position()).toBe(0);
    expect(await t.triggers()).toHaveLength(0);
    const rows = t.engine.status().strategy.tables![0]!.rows;
    expect(rows.map((r) => r[2])).toContain("Closed long");
  });
});

describe("DCA on practice money", () => {
  it("buys on schedule, moves the take-profit to the new average entry, and starts a new round after it fills", async () => {
    const cfg: BotConfig = { ...base, preset: "dca", dcaEveryHours: 4, orderUsd: 200, stopLossPct: 0, takeProfitPct: 2 };
    const t = await setup(cfg, [4000]);
    const start = t.clock.now;
    t.info.mids.ETH = 4000;
    await t.engine.tick();
    expect((await t.paper.fills(0)).length).toBe(1);
    let trig = await t.triggers();
    expect(trig).toHaveLength(1);
    expect(trig[0]!.trigger!.tpsl).toBe("tp");
    const firstTp = trig[0]!.trigger!.px;

    t.clock.now = start + 1 * H;
    t.info.mids.ETH = 3900;
    await t.engine.tick();
    expect((await t.paper.fills(0)).length).toBe(1); // not time yet

    t.clock.now = start + 4 * H;
    await t.engine.tick();
    expect((await t.paper.fills(0)).length).toBe(2);
    const avg = (await t.paper.account()).positions[0]!.entryPx;
    expect(avg).toBeLessThan(4000);
    trig = await t.triggers();
    expect(trig).toHaveLength(1);
    expect(trig[0]!.trigger!.px).toBeCloseTo(avg * 1.02, 0);
    expect(trig[0]!.trigger!.px).toBeLessThan(firstTp);
    expect(trig[0]!.size).toBeCloseTo((await t.position()), 6);

    t.clock.now = start + 5 * H;
    t.info.mids.ETH = 4100; // past the take-profit
    await t.engine.tick();
    const fills = await t.paper.fills(0);
    const close = fills.find((f) => f.dir === "Close Long")!;
    expect(close.closedPnl).toBeGreaterThan(0);
    // A new round started straight away with one buy.
    expect(fills.filter((f) => f.dir === "Open Long")).toHaveLength(3);
    expect(await t.position()).toBeCloseTo(0.0487, 3);
    const st = t.engine.status().strategy;
    expect(st.metrics!.find((m) => m.label === "Buys this round")!.value).toBe("1");
    expect(st.tables![0]!.rows.map((r) => r[1])).toContain("Take-profit hit");
    expect(st.headline).toBe("Buy $200 of ETH-PERP every 4 hours, take profit at +2% on the average entry");
  });
});

describe("settings", () => {
  it("explains what is wrong in plain words", async () => {
    const market = new MarketData(fakeInfo(), 0);
    await market.load();
    expect(await validateBot(tradingBotApp.defaults, market)).toEqual([]);
    expect((await validateBot({ ...base, orderUsd: 5 }, market)).join()).toMatch(/minimum/);
    expect((await validateBot({ ...base, fastLength: 30, slowLength: 20 }, market)).join()).toMatch(/shorter/);
    expect((await validateBot({ ...base, preset: "dca", direction: "short" }, market)).join()).toMatch(/only buys/);
    expect((await validateBot({ ...base, leverage: 20, stopLossPct: 6 }, market)).join()).toMatch(/liquidated/);
    expect((await validateBot({ ...base, coin: "@107" }, market)).join()).toMatch(/perp/);
  });
});
