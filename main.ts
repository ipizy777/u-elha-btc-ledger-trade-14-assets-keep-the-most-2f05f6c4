// BTC Ledger bot: "patient trend holder with shock exits".
//
// Idea: on the practice window every asset quoted in BTC trends up smoothly
// (BTC itself fell ~11% in USD, so the alts rose ~7-10% against it), while
// one-candle momentum whipsaws (the kit's momentum baseline scores only
// 0.62 BTC: 440 trades of fees and reversals). So this bot behaves like a
// buy-and-hold of the strongest asset, and only leaves when something is
// genuinely wrong:
//
//   * ENTER: after a 2-hour warmup (8 candles), buy 100% of holdings in the
//     asset with the strongest 2-hour log return, provided it is positive.
//     One position at a time; no pyramiding, no second-guessing noise.
//   * STAY: hold through ordinary 15-minute noise. No exit on a single red
//     candle, no exit on a small pullback.
//   * EXIT (any one fires, sell 100% of the position):
//       - SHOCK: the last hour's log return is below -1.5% (a fast drop);
//       - TREND BREAK: the last 2 hours' log return is below -2%;
//       - TRAILING STOP: the position is worth 2.5% less than its peak;
//       - EQUITY GUARD: total holdings have fallen 2% below their peak.
//     After a guard exit the bot sits out a short cooldown (4 steps).
//   * RE-ENTER: once out, only when the 2-hour return is back above +0.3%.
//   * MIN-TRADE PROBE: if no trade has filled by step 200, buy 20% of the
//     best-ranked asset, so the entry always clears the competition's
//     one-filled-trade bar even in a window where nothing ever trends up.
//
// The bot mirrors its own ledger (BTC balance, quantities, pending orders)
// from the candle stream alone, exactly the way the replay settles fills:
// an order decided on a line fills at that asset's next candle open. All
// decisions are pure functions of the candles seen so far: no randomness,
// no clock, no network, no file reads. Two runs on the same candles give
// byte-identical decisions.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line in, exactly one
// JSON decision out ({"action":"hold"} or {"action":"buy"|"sell","pct":N},
// N a whole number 20-100), then exit at end of input. Prices are exact
// integer strings in pBTC; comparisons that matter use BigInt, while the
// signal arithmetic (log returns, equity estimates) uses floats, which is
// far more precision than the ~1% thresholds need.

const STEP_MS = 15 * 60_000;
const HOLD = '{"action":"hold"}\n';

// Strategy constants (see STRATEGY.md for why each value was chosen).
const WARMUP = 8; // candles of history before the first entry (2 hours)
const SHORT = 4; // 1-hour window for the shock test
const BUY_THR = 0; // 2h log return must be positive to enter
const REENTER_THR = 0.003; // 2h log return to re-enter after an exit
const SHOCK = -0.015; // 1h log return below this: exit
const SLOW_EXIT = -0.02; // 2h log return below this: exit
const TRAIL = 0.025; // position value 2.5% under its peak: exit
const GUARD = 0.02; // equity 2% under its peak: exit everything
const COOLDOWN = 4; // steps to sit out after a guard exit
const PROBE_STEP = 200; // if nothing traded yet by this step, probe in
const PROBE_PCT = 20;

const ASSETS = ['ETH', 'SOL', 'RAY'] as const;
type Asset = (typeof ASSETS)[number];

interface Pending {
  side: 'buy' | 'sell';
  amount: number; // buy: pBTC spend; sell: asset quantity
  t: number;
}

interface View {
  closes: number[]; // BTC-quoted closes, as plain numbers (pBTC per unit)
  latest: number; // latest close
  qty: number; // asset units held (float mirror of the exact ledger)
  pending: Pending | null;
  peakValue: number; // peak value of the current position, in BTC
  exited: boolean; // shock-exited: needs the stronger re-entry signal
}

const views = new Map<Asset, View>();
for (const a of ASSETS) {
  views.set(a, { closes: [], latest: 0, qty: 0, pending: null, peakValue: 0, exited: false });
}

let btc = 1; // BTC balance, float mirror (1 = 1 BTC)
let peakEquity = 1;
let coolUntil = -1;
let trades = 0; // fills observed
let probePlaced = false;
let firstT = -1;
let lastStep = -1;
let bestStep = -1; // step the cached best-asset pick belongs to
let bestAssetCache: Asset | null = null;

/** The asset with the strongest 2-hour log return, cached per step so two
 * lines of one step cannot pick two different "best" assets on float ties. */
function bestAsset(): Asset | null {
  if (bestStep === lastStep && bestAssetCache !== undefined) return bestAssetCache;
  let best: Asset | null = null;
  let bestR = -Infinity;
  for (const x of ASSETS) {
    const rx = logRet(views.get(x)!, WARMUP);
    if (rx !== null && rx > bestR) {
      bestR = rx;
      best = x;
    }
  }
  bestStep = lastStep;
  bestAssetCache = best;
  return best;
}

/** Log return of an asset's closes over the last `h` candles, or null. */
function logRet(v: View, h: number): number | null {
  const c = v.closes;
  if (c.length <= h) return null;
  return Math.log(c[c.length - 1]! / c[c.length - 1 - h]!);
}

/** Mirror of total holdings: BTC plus every position at its latest close. */
function equity(): number {
  let e = btc;
  for (const v of views.values()) if (v.qty > 0) e += v.qty * v.latest;
  return e;
}

/** Settle this asset's pending order against the candle it fills at. */
function settle(v: View, t: number, open: number): void {
  const p = v.pending;
  if (p === null) return;
  if (t === p.t + STEP_MS) {
    if (p.side === 'buy') {
      const q = (p.amount * 0.997) / open;
      if (q > 0) {
        btc -= p.amount;
        v.qty += q;
        v.peakValue = p.amount;
        trades += 1;
      }
    } else {
      btc += p.amount * open * 0.997;
      v.qty -= p.amount;
      if (v.qty <= 1e-15) {
        v.qty = 0;
        v.peakValue = 0;
      }
      trades += 1;
    }
  } else if (t > p.t + STEP_MS) {
    // No candle at the next step: the replay rejected the order.
    if (p.side === 'buy') {
      // Nothing was spent; the mirror never deducted it.
    }
  }
  v.pending = null;
}

function sellAll(a: Asset, v: View, t: number): string {
  if (v.qty <= 0 || v.pending !== null) return HOLD;
  v.pending = { side: 'sell', amount: v.qty, t };
  v.exited = true;
  return '{"action":"sell","pct":100}\n';
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !ASSETS.includes(asset as Asset) ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset as Asset;
  const v = views.get(a)!;
  const o = BigInt(open);
  const k = BigInt(close);
  if (o <= 0n || k <= 0n) return HOLD;
  const openNum = Number(o) / 1e12;
  const closeNum = Number(k) / 1e12;
  if (firstT === -1) firstT = t as number;
  const step = Math.round(((t as number) - firstT) / STEP_MS);
  lastStep = step;

  settle(v, t as number, openNum);
  v.latest = closeNum;
  v.closes.push(closeNum);
  if (v.qty > 0) v.peakValue = Math.max(v.peakValue, v.qty * closeNum);

  const eq = equity();
  peakEquity = Math.max(peakEquity, eq);

  // Last step: an order decided now never fills, so never trade.
  if (step >= 287) return HOLD;

  // Equity guard: exit everything, then sit out a cooldown.
  if (eq < peakEquity * (1 - GUARD)) {
    if (v.qty > 0) return sellAll(a, v, t as number);
    coolUntil = step + COOLDOWN;
    return HOLD;
  }
  if (step <= coolUntil) return HOLD;

  const rW = logRet(v, WARMUP);
  const rS = logRet(v, SHORT);
  if (rW === null || rS === null) return HOLD;

  if (v.qty > 0) {
    // Shock exits: fast drop, trend break, or trailing stop.
    if (rS < SHOCK) return sellAll(a, v, t as number);
    if (rW < SLOW_EXIT) return sellAll(a, v, t as number);
    if (v.peakValue > 0 && v.qty * closeNum < v.peakValue * (1 - TRAIL)) {
      return sellAll(a, v, t as number);
    }
    return HOLD;
  }

  // Not holding: enter only the strongest asset, and only on a positive trend
  // (a stronger bar after a shock exit).
  const thr = v.exited ? REENTER_THR : BUY_THR;
  if (rW < thr) {
    // Min-trade probe: if nothing has filled by step 200, buy 20% of the
    // best-ranked asset so the entry always clears the one-filled-trade bar,
    // even in a window where nothing ever trends up.
    if (trades === 0 && !probePlaced && step >= PROBE_STEP) {
      if (bestAsset() === a) {
        let waiting = 0;
        for (const x of views.values()) if (x.pending?.side === 'buy') waiting += x.pending.amount;
        const spend = Math.min((eq * PROBE_PCT) / 100, btc - waiting);
        if (spend > 0) {
          v.pending = { side: 'buy', amount: spend, t: t as number };
          v.exited = false;
          probePlaced = true;
          return '{"action":"buy","pct":20}\n';
        }
      }
    }
    return HOLD;
  }
  if (bestAsset() !== a) return HOLD;
  let nPos = 0;
  for (const x of views.values()) if (x.qty > 0) nPos += 1;
  if (nPos >= 1) return HOLD;
  let waiting = 0;
  for (const x of views.values()) if (x.pending?.side === 'buy') waiting += x.pending.amount;
  const spend = Math.min(eq, btc - waiting);
  if (spend <= 0) return HOLD;
  v.pending = { side: 'buy', amount: spend, t: t as number };
  v.exited = false;
  return '{"action":"buy","pct":100}\n';
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
