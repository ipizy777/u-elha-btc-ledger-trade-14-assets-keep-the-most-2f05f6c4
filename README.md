# BTC Ledger bot — patient trend holder with shock exits

![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/ipizy777/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/ipizy777/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for **BTC Ledger: Trade 14 Assets, Keep the Most BTC**
(`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`) on make.fun.
The bot starts with 1 BTC of paper money, trades ETH, SOL and RAY quoted in
BTC on 15-minute candles, and is scored on final BTC × (1 − worst drawdown).

## Files

- `main.ts` — the bot (Node 22+ erasable TypeScript, no dependencies).
  Reads one JSON candle per line on stdin, answers each with one JSON
  decision (`hold`, or `buy`/`sell` with a whole-number `pct` 20–100).
- `STRATEGY.md` — how it decides, and the practice-window evidence.
- `LICENSE` — MIT (anchor commit by the make.fun kit).

## Strategy in one paragraph

Buy 100% of holdings in the asset with the strongest 2-hour trend once it
is positive, hold through ordinary noise, and exit everything only on a
real shock: a −1.5% hour, a −2% two-hour trend break, a 2.5% trailing stop,
or a 2% equity drawdown. Re-enter only when the trend is back. If nothing
ever trends up, a 20% probe trade by step 200 keeps the entry eligible.

## Practice-window result (harness sim, exact integer replay)

- **Score 1,068,699,675,780 pBTC** — final 1.0884 BTC, worst drawdown
  1.81%, 1 filled trade, 0 rejected, 0 malformed decisions.
- Baselines on the same window: hold 1,000,000,000,000 (0 trades,
  ineligible); momentum 620,892,344,722 (440 trades).
