<!-- hypr:header -->
<p align="center">
  <a href="https://hypr.markets?utm_source=github&utm_medium=trading-bot&utm_campaign=readme&utm_content=logo"><img src="docs/hypr-markets-logo.png" alt="Hypr Markets" width="72" height="72"></a>
</p>

<h1 align="center">Hyperliquid Trading Bot</h1>

<p align="center"><b>EMA cross, RSI, breakout and DCA strategies with stop-loss and take-profit.</b><br>Free and open source, for Mac, Windows and Linux. Made by <a href="https://hypr.markets?utm_source=github&utm_medium=trading-bot&utm_campaign=readme&utm_content=byline">Hypr Markets</a>.</p>

<p align="center">
  <a href="https://github.com/hypr-markets/hyperliquid-trading-bot/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/hypr-markets/hyperliquid-trading-bot?label=release&color=9ABFBB"></a>
  <a href="https://github.com/hypr-markets/hyperliquid-trading-bot/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/hypr-markets/hyperliquid-trading-bot/total?color=8FB3D4"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-30343C">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-30343C"></a>
</p>

<p align="center">
  <a href="https://github.com/hypr-markets/hyperliquid-trading-bot/releases/latest/download/Hypr-Trading-Bot-mac.dmg"><b>Download for Mac</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/hypr-markets/hyperliquid-trading-bot/releases/latest/download/Hypr-Trading-Bot-windows-setup.exe"><b>Download for Windows</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/hypr-markets/hyperliquid-trading-bot/releases/latest/download/Hypr-Trading-Bot-linux.AppImage">Linux</a> &nbsp;·&nbsp;
  <a href="https://app.hypr.markets/tools/hyperliquid-trading-bot?utm_source=github&utm_medium=trading-bot&utm_campaign=readme&utm_content=title">Website</a>
</p>

<p align="center"><img src="docs/screenshot-dashboard.png" alt="Hyperliquid Trading Bot dashboard running in practice mode" width="900"></p>
<!-- /hypr:header -->




## What it does

Pick a market (for example ETH-PERP), a candle size (5m, 15m, 1h, 4h or 1d) and one of four rules:

| Rule | Buys when | Sells when |
| --- | --- | --- |
| **EMA cross** | the fast moving average (default 9 candles) crosses above the slow one (default 21) | the fast one crosses back below |
| **RSI** | RSI (default 14, Wilder's smoothing) climbs back up through the oversold level (default 30) | RSI falls back down through the overbought level (default 70) |
| **Breakout** | a candle closes above the highest high of the last N candles (default 20) | a candle closes below the lowest low of the last N candles |
| **DCA** | every X hours (default 24), a fixed USDC amount, no indicator | the take-profit on the average entry is reached: the round closes and a new one starts |

Settings shared by every rule:

- **Direction**: long and short (flip on every signal), long only (a sell signal just closes the long), or short only
  (a buy signal just closes the short). DCA always buys.
- **Order size** in USDC: the value of each trade. Margin used = order size ÷ leverage.
- **Leverage.**
- **Stop-loss % and take-profit %** from your average entry (0 = off). They are placed as trigger orders on
  Hyperliquid, so they work while the app or your computer is off. The bot replaces them whenever the position
  changes (a new entry, a flip, or another DCA buy).

**Closed candles only.** The bot always acts on closed candles: a signal counts when its candle has closed, never
while it is still forming, so a signal cannot appear and then disappear. Each signal is acted on once. Signals from
before you pressed Start are ignored; the bot waits for the next one. If the app was closed while candles closed, it
acts on the most recent signal it missed. This setting cannot be turned off.

The dashboard shows the rule in plain words ("EMA 9/21 cross on ETH-PERP, 1h candles"), the price, the indicator
values, the current reading, your position, the stop-loss and take-profit prices, the next DCA buy, and the last
10 signals with what the bot did about each.

## Download

| System | File |
| --- | --- |
| Mac | [Hypr-Trading-Bot-mac.dmg](https://github.com/hypr-markets/hyperliquid-trading-bot/releases/latest/download/Hypr-Trading-Bot-mac.dmg) |
| Windows | [Hypr-Trading-Bot-windows-setup.exe](https://github.com/hypr-markets/hyperliquid-trading-bot/releases/latest/download/Hypr-Trading-Bot-windows-setup.exe) |
| Linux | [Hypr-Trading-Bot-linux.AppImage](https://github.com/hypr-markets/hyperliquid-trading-bot/releases/latest/download/Hypr-Trading-Bot-linux.AppImage) |

The builds are not code-signed yet. On Windows, if SmartScreen warns you, choose **More info**, then **Run anyway**.
On a Mac, open the app once, choose **Done** when macOS says it cannot verify it, then go to **System Settings >
Privacy & Security** and choose **Open Anyway**.

## Practice mode

The app opens in practice mode: live Hyperliquid prices, pretend money (10,000 USDC by default), nothing is signed
or sent. Fees and funding are included, so practice results include every cost. It does not model
partial fills, the order book or liquidation, so live results will differ. Try your rule here first.

## Connecting your account

1. Choose **Live** in the app. It creates a trading key on your computer and stores it encrypted. The key can place
   and cancel orders but **cannot withdraw or transfer your funds**.
2. The app opens [app.hypr.markets/tools/connect](https://app.hypr.markets/tools/connect). Connect your wallet there
   and approve the key (named "Hypr Bot"). You sign with your own wallet; the app never
   sees your wallet's private key.
3. Back in the app, press Start.

You can remove the key at any time in Hyperliquid's API settings.

## Build from source

Requires Node.js 20 or newer.

```
git clone https://github.com/hypr-markets/hyperliquid-trading-bot
cd hyperliquid-trading-bot
npm install
node scripts/build-app.mjs trading-bot
npx electron apps/trading-bot
```

Run the tests with `npx vitest run apps/trading-bot`. The rule logic is in `apps/trading-bot/src/strategy.ts` and
the indicators in `apps/trading-bot/src/indicators.ts`.

## Risks

Read these before you trade real money.

- **Indicators lag.** Every signal comes after the move has started. Entries are late and exits give back part of
  the gain.
- **Sideways markets lose money.** When the price chops up and down, these rules buy, get stopped or flipped, and
  sell again, paying fees each time. Long losing streaks are normal for trend and breakout rules.
- **Leverage.** It multiplies gains and losses. A move of about 100% ÷ leverage against you can liquidate the
  position, and in a fast market the stop-loss can fill worse than its price or after liquidation.
- **DCA without a stop-loss** keeps buying as the price falls. Your position and its loss can grow large.
- **Stopping the bot cancels its orders, including the stop-loss and take-profit.** "Close the bot's positions when
  it stops" is ticked by default; if you untick it, the position stays open without protection.
- **The bot only trades while the app runs** (it keeps running in the tray/menu bar when you close the window). The
  stop-loss and take-profit stay on Hyperliquid while it is off; new signals and DCA buys do not happen.
- The bot treats the whole position on its market as its own. Do not trade the same market by hand while it runs.
- Software can have bugs and exchanges can have outages. Past results do not predict future ones. Nothing here is
  financial advice. Only trade money you can afford to lose.

<!-- hypr:more -->
## Screenshots

<p align="center"><img src="docs/screenshot-welcome.png" alt="Welcome screen: practice mode or connect your Hyperliquid account" width="900"></p>

## More free Hyperliquid tools by Hypr Markets

- [Hyperliquid Grid Bot](https://github.com/hypr-markets/hyperliquid-grid-bot): free grid trading bot for Hyperliquid perps and spot.
- [Hyperliquid Copy Trading Bot](https://github.com/hypr-markets/hyperliquid-copy-trading-bot): copy any Hyperliquid wallet or vault automatically.
- [Hyperliquid Martingale & DCA Bot](https://github.com/hypr-markets/hyperliquid-martingale-dca-bot): safety orders, a take-profit that follows the average, and a stop-loss.
- [Hyperliquid Portfolio Rebalancer](https://github.com/hypr-markets/hyperliquid-portfolio-rebalancer): hold a target crypto mix and rebalance automatically.
- [Hyperliquid Funding Rate Arbitrage Bot](https://github.com/hypr-markets/hyperliquid-funding-rate-arbitrage-bot): delta-neutral spot long + perp short that collects funding.
- [Hyperliquid Telegram & Discord Signal Bot](https://github.com/hypr-markets/hyperliquid-telegram-discord-signal-bot): auto-trade Telegram and Discord signals on Hyperliquid.

All apps, guides and calculators: [hypr.markets](https://hypr.markets?utm_source=github&utm_medium=trading-bot&utm_campaign=readme&utm_content=more) · [Free Hyperliquid tools](https://app.hypr.markets/downloads?utm_source=github&utm_medium=trading-bot&utm_campaign=readme&utm_content=more) · [Hyperliquid calculators](https://app.hypr.markets/tools?utm_source=github&utm_medium=trading-bot&utm_campaign=readme&utm_content=more)
<!-- /hypr:more -->

## License

MIT. Made by [Hypr Markets](https://app.hypr.markets).
