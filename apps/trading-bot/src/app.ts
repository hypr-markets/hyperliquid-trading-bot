import type { AppDefinition } from "@hypr/core";
import { TradingBotStrategy, validateBot, type BotConfig } from "./strategy.ts";

const preset = (p: BotConfig["preset"]) => ({ key: "preset", equals: p });

export const tradingBotApp: AppDefinition<BotConfig> = {
  id: "trading-bot",
  name: "Hypr Trading Bot",
  agentName: "Hypr Bot",
  tagline: "Trade one Hyperliquid perp with simple rules: EMA cross, RSI, breakout or DCA, with a stop-loss and take-profit.",
  description:
    "Pick a ready-made rule and a market. The bot reads closed candles, buys or sells when the rule gives a signal, and keeps a stop-loss and take-profit on Hyperliquid for every position. The rules are well known and easy to check, not secret: they follow trends late and lose money when the market moves sideways.",
  howItWorks: [
    "Pick a rule: EMA cross, RSI, breakout, or DCA (buy on a timer).",
    "Closed candles only: a signal counts when its candle closes, and fires once.",
    "Protection on the exchange: stop-loss and take-profit work while the app is closed.",
    "You stay in control: practice mode, safety limits, and Stop cancels the bot's orders.",
  ],
  fields: [
    { key: "coin", label: "Market", type: "market", kind: "perp", group: "Market", help: "One perp market, for example ETH-PERP." },
    {
      key: "interval",
      label: "Candle size",
      type: "select",
      group: "Market",
      options: [
        { value: "5m", label: "5 minutes" },
        { value: "15m", label: "15 minutes" },
        { value: "1h", label: "1 hour" },
        { value: "4h", label: "4 hours" },
        { value: "1d", label: "1 day" },
      ],
      help: "Signals are checked when each candle closes. Short candles trade more often and give more false signals.",
    },
    {
      key: "preset",
      label: "Rule",
      type: "select",
      group: "Rule",
      options: [
        { value: "ema-cross", label: "EMA cross: follow the trend" },
        { value: "rsi", label: "RSI: buy dips, sell rallies" },
        { value: "breakout", label: "Breakout: trade new highs and lows" },
        { value: "dca", label: "DCA: buy a fixed amount on a timer" },
      ],
    },
    { key: "fastLength", label: "Fast EMA", type: "number", min: 2, max: 200, step: 1, unit: "candles", group: "Rule", showIf: preset("ema-cross"), help: "Buy when the fast average crosses above the slow one." },
    { key: "slowLength", label: "Slow EMA", type: "number", min: 3, max: 400, step: 1, unit: "candles", group: "Rule", showIf: preset("ema-cross"), help: "Sell when the fast average crosses back below it." },
    { key: "rsiLength", label: "RSI length", type: "number", min: 2, max: 100, step: 1, unit: "candles", group: "Rule", showIf: preset("rsi") },
    { key: "oversold", label: "Oversold level", type: "number", min: 1, max: 99, step: 1, group: "Rule", showIf: preset("rsi"), help: "Buy when RSI climbs back up through this level." },
    { key: "overbought", label: "Overbought level", type: "number", min: 1, max: 99, step: 1, group: "Rule", showIf: preset("rsi"), help: "Sell when RSI falls back down through this level." },
    { key: "channelLength", label: "Channel length", type: "number", min: 2, max: 500, step: 1, unit: "candles", group: "Rule", showIf: preset("breakout"), help: "Buy on a close above the highest high of this many candles, sell on a close below the lowest low." },
    { key: "dcaEveryHours", label: "Buy every", type: "number", min: 0.25, max: 720, unit: "hours", group: "Rule", showIf: preset("dca"), help: "The first buy is when you press Start. After a take-profit a new round starts straight away." },
    {
      key: "direction",
      label: "Direction",
      type: "select",
      group: "Size and protection",
      options: [
        { value: "both", label: "Long and short: flip on every signal" },
        { value: "long", label: "Long only: a sell signal just closes the long" },
        { value: "short", label: "Short only: a buy signal just closes the short" },
      ],
      help: "DCA always buys.",
    },
    { key: "orderUsd", label: "Order size", type: "number", unit: "USDC", min: 11, group: "Size and protection", help: "Value of each trade. Margin used = order size ÷ leverage." },
    { key: "leverage", label: "Leverage", type: "number", unit: "×", min: 1, max: 50, step: 1, group: "Size and protection", help: "Higher leverage means a smaller move can liquidate you." },
    { key: "stopLossPct", label: "Stop-loss", type: "number", unit: "%", min: 0, max: 99, group: "Size and protection", help: "Distance from your average entry. 0 = off. Kept on Hyperliquid, so it works while the app is closed." },
    { key: "takeProfitPct", label: "Take-profit", type: "number", unit: "%", min: 0, max: 1000, group: "Size and protection", help: "Distance from your average entry. 0 = off. For DCA this closes the round." },
  ],
  defaults: {
    coin: "ETH",
    preset: "ema-cross",
    interval: "1h",
    direction: "both",
    orderUsd: 100,
    leverage: 3,
    stopLossPct: 3,
    takeProfitPct: 6,
    fastLength: 9,
    slowLength: 21,
    rsiLength: 14,
    oversold: 30,
    overbought: 70,
    channelLength: 20,
    dcaEveryHours: 24,
  },
  validate: validateBot,
  create: () => new TradingBotStrategy(),
  intervalMs: 10_000,
  // Stop cancels every order, including the stop-loss and take-profit, so closing the position is the safer default.
  riskDefaults: { maxLossUsd: 0, closeOnStop: true },
  warnings: [
    "Indicators lag: every signal comes after the move has started, so entries are late and exits give back part of the gain.",
    "In sideways markets these rules whipsaw: they buy, get stopped or flipped, and sell again, losing fees and small amounts each time. Losing streaks are normal.",
    "Leverage multiplies gains and losses. A move against you of about 100% ÷ leverage can liquidate the position before the stop-loss fills.",
    "Past results do not predict future ones. Try the rule in practice mode first and only trade money you can afford to lose.",
  ],
};
