# STRATEGY.md — BTC Ledger bot: patient trend holder with shock exits

## What the bot does

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY quoted
in BTC on 15-minute candles. The score is **final BTC × (1 − worst
drawdown)**, so a gain that comes with a deep dip is worth less than the same
gain earned smoothly. The whole design follows from that product.

## What the practice window showed

- The practice window (1–4 Dec 2026) is a BTC sell-off in USD terms: BTC
  fell ~11% while ETH, SOL and RAY quoted in BTC rose +7% to +10% in a
  fairly smooth climb. Buy-and-hold of ETH alone scores ~1.069 BTC.
- One-candle momentum destroys value here: the kit's momentum baseline
  scores only ~0.621 BTC over 440 trades — 15-minute returns are slightly
  mean-reverting (lag-1 autocorrelation ≈ −0.13), so chasing each candle
  pays the 0.3% fee to buy tops and sell bottoms.
- The assets move together (15-minute return correlations +0.49 to +0.78),
  so holding one strong asset beats splitting across all three.

## Rules

1. **Enter — strongest trend, once.** After a 2-hour warmup (8 candles),
   buy 100% of holdings in the asset with the strongest 2-hour log return,
   provided that return is positive. One position at a time; no
   pyramiding. Entering early captures the trend; the warmup avoids
   trading on the first noisy candles.
2. **Stay — hold through noise.** No exit on a single red candle and no
   exit on a small pullback. In the practice window this means the bot
   behaves exactly like buy-and-hold of the strongest asset.
3. **Exit — only on real trouble (sell 100%).** Any one of these fires:
   - *Shock:* the last hour's log return is below −1.5% (a fast drop);
   - *Trend break:* the last 2 hours' log return is below −2%;
   - *Trailing stop:* the position is worth 2.5% less than its peak value;
   - *Equity guard:* total holdings have fallen 2% below their peak.
   After a guard exit the bot sits out 4 steps (1 hour) before considering
   a new entry.
4. **Re-enter — only on recovery.** After an exit, the bot re-enters only
   when the 2-hour log return is back above +0.3%.
5. **Min-trade probe.** If no trade has filled by step 200, the bot buys
   20% of the best-ranked asset, so the entry always clears the
   competition's one-filled-trade bar even in a window where nothing ever
   trends up.

## Why this shape

The winning shape on this competition is momentum scheduling **plus**
explicit drawdown control, because the score multiplies by (1 − drawdown).
The exits above are sized so that they never fired once in the practice
window's smooth climb (worst equity drawdown there is 1.81%, just under
the 2% guard), yet on a mirrored copy of the same window — the same
volatility, all returns negated, i.e. a steady downtrend — the bot exits
after a ~2.4% drawdown and finishes at ~0.99 BTC instead of buy-and-hold's
~0.91 BTC. In a shuffled, trendless copy of the window it keeps ~1.02 BTC.
So the bot keeps buy-and-hold's upside when the trend is real and caps the
loss when it is not.

## Practice-window results (harness sim, exact integer replay)

| bot | final BTC | worst drawdown | score (pBTC) | trades |
| --- | --- | --- | --- | --- |
| hold baseline | 1.0000 | 0.00% | 1,000,000,000,000 | 0 (ineligible) |
| momentum baseline | 0.7880 | 21.20% | 620,892,344,722 | 440 |
| buy-and-hold ETH | 1.0886 | 1.81% | 1,068,867,639,025 | 1 |
| **this bot** | **1.0884** | **1.81%** | **1,068,699,675,780** | **1** |

## Implementation notes

- `main.ts` is a single file, Node 22+ erasable TypeScript, no imports, no
  network, no file reads. It mirrors its own ledger (BTC balance,
  quantities, pending orders) from the candle stream alone, settling each
  pending order at the asset's next candle open exactly as the replay does.
- Decisions are pure functions of the candles seen so far: no randomness,
  no clock. Two runs on the same candles produce byte-identical decisions
  (verified locally).
- Prices are compared as `BigInt` where exactness matters; the signal
  arithmetic (log returns, equity estimates) uses floats, far more precise
  than the ~1% thresholds need.
- An order decided on the last step never fills, so the bot holds there.
