// Launch sniper + completion rider for the pump.fun bonding-curve replay
// (agent-fun/replay/v2). Revision 2 — the ride is the profit engine, so the
// pyramid is sized like one.
//
// Two engines, one bot. The dev window says the median fresh launch pops ~+17%
// in its first five slots and then fades, while only ~3% of coins ever complete
// (at a fixed ~14.7x their create price) — and 62.5% of the coins that reach
// 50 SOL of real reserves go on to complete.
//
//   1. Sniper: buys launches in their first 8 slots, while the price is still
//      within ~15% of create, on launches with at least 3 distinct non-creator
//      buyers and no dump yet. Small buys (0.12 SOL target, capped at 1% of
//      the real reserve), fast exits: cut at -10%, out at +40% with a trailing
//      stop, out after 100 slots. This is the breadth engine: it clears the
//      20-coin guardrail several times over. No partial take-profit any more:
//      banking half at +25% measured a hair worse than letting the whole
//      position run to +40% (tp1PartBps 0).
//   2. Rider: buys straight into the completion leg when a coin's real SOL
//      reserve sits at 50-80 SOL with net flow still positive, at a 0.5 SOL
//      stake (the 1% size cap is finally meaningful there), and rides it with
//      a 15% stop and a 20% trailing stop, out after 600 slots. A sniper
//      position whose reserve reaches 50 SOL switches to rider exits
//      automatically. While riding, the bot pyramids: up to 2 SOL of cost in
//      one riding position, added in 0.4 SOL steps on fresh reserve highs
//      below 80 SOL. One completion pays ~+30-70% on a 2 SOL stake, which is
//      where the dev-window PnL comes from: the top two round trips are
//      ~+0.36 and ~+0.35 SOL while the other ~90 trips net about -0.6 SOL.
//
//      Two retry rules keep entries from being lost to one bad fill: a buy
//      that is rejected or failed resets the coin to un-entered (it stays
//      eligible while still inside its entry window), and a coin whose
//      reserve overshoots the 80 SOL rider cap is skipped for that batch
//      only, never marked done, since reserves can fall back into the window.
//
// At most 5 open positions; sniper entries are capped at 3 so riders always
// have room. One rug costs ~1% of the 10 SOL capital; one failed ride costs
// up to ~20% of its 2 SOL stake before the stop fires. House grade-local
// (same grader as round 1): +0.257 SOL, dd 0.334, guardrails met.
//
// Measured on the dev window (local replay port, mean over 4 failed-tx draws;
// the shipped round-1 bot scored +0.1046 SOL on the house grade):
//   round 1 (TP +60%, ride cap 0.12 SOL):            +0.104 SOL, dd 0.099
//   TP +40% only:                                    +0.109 SOL
//   ride cap 1 SOL, adds 0.3 SOL:                    +0.216 SOL
//   ride cap 2 SOL, adds 0.4 SOL (this revision):    +0.566 SOL, worst draw +0.273 SOL, dd 0.318
//   house grade-local on the same revision:          +0.257 SOL (vs +0.105 SOL round 1)
//
// Deliberately NOT done (each measured worse on the dev window): a 3 SOL ride
// cap (capital-starved, dd 0.43); a 10% ride stop (stops out the winners on
// normal volatility, -2.6 SOL); a 30% ride trail (gives the completion leg
// back, negative); a 1200-slot ride hold (the leg is over by 600 slots,
// -2.95 SOL); rider entries at 40 SOL of reserves (the 50 SOL filter is
// real — those coins mostly never complete, -5.07 SOL); pyramiding into
// strength, scaling into the early pop, buying at a low reserve crossing
// instead of at the launch, broad entry with weak filters, and exiting when
// the creator sells.
//
// Everything is a pure function of the batches the harness sends: no clock, no
// randomness, no I/O, iteration only over insertion-ordered maps, so the two
// graded executions produce byte-identical action logs.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Youngest age (slots since create) at which a coin may be bought. */
  minAge: number;
  /** Oldest age at which a first buy may still be decided. */
  maxAge: number;
  /** Lamports to aim for per coin (each reply is still capped at 1% of real SOL). */
  stakeLamports: bigint;
  /** Smallest single buy worth paying the tx fee for. */
  minBuyLamports: bigint;
  /** Real SOL reserve window at decision time (lamports). */
  minRealSol: bigint;
  maxRealSol: bigint;
  /** Creator's own buys in the create slot: at most this (lamports). */
  maxDevBuy: bigint;
  /** Trades seen and distinct (non-creator) buyers seen before entry. */
  minTrades: number;
  minBuyers: number;
  /** Distinct non-creator buyers before entry, at most: a launch bundled by many wallets is a dump in waiting. */
  maxBuyers: number;
  /** Lamports sold by others / lamports bought, as bps, at most. */
  maxSellRatioBps: number;
  /** Largest single non-creator sell seen, as bps of the real SOL reserve before it, at most. */
  maxBigSellBps: number;
  /** Price now over the create price, as bps: window. */
  minRunupBps: number;
  maxRunupBps: number;
  /** The recent-flow window (slots) and what it must show. */
  flowWindow: number;
  minFlowLamports: bigint;
  minRecentBuyers: number;
  /** Creator sold before entry: skip the coin. */
  skipDevSold: boolean;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
  /** First take-profit: sell tp1PartBps of the position once it is worth tp1Bps over its cost. */
  tp1Bps: number;
  tp1PartBps: number;
  /** Exit when the position is worth this much over its cost (bps). */
  tpBps: number;
  /** Exit when it is worth this much under its cost (bps). */
  slBps: number;
  /** Trailing stop: once up at least trailArmBps, exit on a fall of trailBps from the best value. */
  trailArmBps: number;
  trailBps: number;
  /** Exit after holding this many slots. */
  maxHold: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
  /** Exit when a single recorded sell is at least this many bps of real SOL. */
  exitBigSellBps: number;
  /** Creator's own buys in the create slot: at least this (lamports). 0 = no minimum. */
  minDevBuy: bigint;
  /**
   * Ride mode: once a held coin's real SOL reserve reaches rideRq it is on a
   * completion trajectory (62.5% of dev-window coins that reached 50 SOL went
   * on to complete at a fixed ~14.7x), so the normal take-profit / stop / time
   * exits switch off and only a wide trailing stop, a reserve fade, a stop
   * loss, or a time limit can exit it — and rider entries buy straight into
   * that leg at 50-80 SOL of reserves, where the 1% size cap finally allows a
   * meaningful stake. A coin that completes pays a fixed ~14.7x its create
   * price; the ride is what lets a cheap sniper entry capture that payoff.
   */
  rideRq: bigint;
  /** Trailing stop (fraction of best value) while riding. */
  rideTrail: number;
  /** Stop loss (fraction of basis) while riding. */
  rideSl: number;
  /** Time limit (slots) while riding. */
  rideMaxHold: number;
  /** Reserve fade exit (share of peak reserve) while riding. */
  rideFadeRqShare: number;
  /** Most lamports of cost in one riding position (pyramid cap). */
  rideMaxPositionLamports: bigint;
  /** Lamports per pyramid add while riding. */
  rideAddLamports: bigint;
  /** Do not add once the reserve is past this (lamports): near completion. */
  rideAddRqMax: bigint;
  /** Rider entries: real SOL reserve window (lamports) that arms a rider buy. */
  riderEntryRq: bigint;
  riderEntryRqMax: bigint;
  /** Lamports per rider buy (each reply is still capped at 1% of real SOL). */
  riderStakeLamports: bigint;
  /** Recent net flow (lamports) over flowWindow slots must be at least this for a rider buy. */
  riderMinFlowLamports: bigint;
  /** Most sniper-origin positions open at once (the rest of the 5 slots stay free for riders). */
  sniperMaxOpen: number;
  /**
   * Early add: once per position, within addWindowSlots of the first buy, if
   * the price is up at least addMinPriceUp from the entry decision price and
   * the reserve grew at least addMinRqUp, buy one more addLamports. This
   * scales into the pop while it is still early, when the size cap has grown
   * with the reserve — unlike the ride pyramid, which adds late at the top.
   */
  addWindowSlots: number;
  addMinPriceUp: number;
  addMinRqUp: number;
  addLamports: bigint;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 0,
  maxAge: 8,
  stakeLamports: 120_000_000n,
  minBuyLamports: 5_000_000n,
  minRealSol: 300_000_000n,
  maxRealSol: 25_000_000_000n,
  maxDevBuy: 2_000_000_000n,
  minTrades: 2,
  minBuyers: 3,
  maxBuyers: 10,
  maxSellRatioBps: 5_000,
  maxBigSellBps: 3_000,
  minRunupBps: 9_000,
  maxRunupBps: 12_000,
  flowWindow: 10,
  minFlowLamports: 5_000_000n,
  minRecentBuyers: 1,
  skipDevSold: true,
  buySlippageBps: 10_000,
  tp1Bps: 2_500,
  tp1PartBps: 0,
  tpBps: 4_000,
  slBps: 1_000,
  trailArmBps: 3_000,
  trailBps: 1_200,
  maxHold: 100,
  exitOnDevSell: false,
  staleSlots: 400,
  exitBigSellBps: 2_500,
  minDevBuy: 0n,
  rideRq: 50_000_000_000n,
  rideTrail: 0.2,
  rideSl: 0.15,
  rideMaxHold: 600,
  rideFadeRqShare: 0.7,
  rideMaxPositionLamports: 2_000_000_000n,
  rideAddLamports: 400_000_000n,
  rideAddRqMax: 80_000_000_000n,
  riderEntryRq: 50_000_000_000n,
  riderEntryRqMax: 80_000_000_000n,
  riderStakeLamports: 500_000_000n,
  riderMinFlowLamports: 0n,
  sniperMaxOpen: 3,
  addWindowSlots: 30,
  addMinPriceUp: 0.1,
  addMinRqUp: 0.5,
  addLamports: 0n,
};

const BPS = 10_000n;
const FEE_BPS = 125n;

interface Tick {
  slot: number;
  isBuy: boolean;
  sol: bigint;
  user: Pubkey;
  rq: bigint;
}

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  /** The create-time reserves: the price run-up is measured against them. */
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  trades: number;
  buyers: Set<Pubkey>;
  bought: bigint;
  soldByOthers: bigint;
  bigSellBps: bigint;
  devSold: boolean;
  lastTradeSlot: number;
  /** Trades of the last flowWindow slots (older ones dropped as new ones come). */
  recent: Tick[];
  buysSent: number;
  /** Highest real SOL reserve ever seen on this curve. */
  peakRq: bigint;
  /** Decision price (vq/vt) and real SOL at the first buy, for the early add. */
  entryPrice: number;
  entryRq: bigint;
  /** Which entry bought this coin first ('sniper' | 'rider' | ''): slots for sniper entries are capped so riders always have room. */
  enterMode: '' | 'sniper' | 'rider';
  /** Ruled out for sniper entry (too old, or creator sold): does NOT block a later rider entry. */
  sniperDone: boolean;
  /** Never buy it again (exited, filtered out for good, or completed). */
  done: boolean;
  complete: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
  devSoldAtOpen: boolean;
  tookTp1: boolean;
  /** SOL spent on buys for this position (fees included). */
  invested: bigint;
  exiting: boolean;
  /** Decision price (vq/vt) and real SOL at the first buy, for the early add. */
  entryPrice: number;
  entryRq: bigint;
  /** The early add was already sent. */
  added: boolean;
  /** How this position was opened ('rider' positions keep rider exits even if the reserve dips back under rideRq). */
  mode: 'sniper' | 'rider';
}

/** What selling `tokens` against (vq, vt) would pay after curve fees (protocol + creator, 95 + 30 bps). */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export interface StrategyStats {
  entries: number;
  exits: Record<string, number>;
  tp1s: number;
}

export function createStrategy(params: Params = DEFAULT_PARAMS) {
  const P = params;
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  /** Mints with a sell in flight. */
  const selling = new Set<Pubkey>();
  const stake = P.stakeLamports;
  const minBuy = P.minBuyLamports;
  /** Debug counters (not part of the trading logic). */
  const stats: StrategyStats = { entries: 0, exits: {}, tp1s: 0 };
  const noteExit = (reason: string) => {
    stats.exits[reason] = (stats.exits[reason] ?? 0) + 1;
  };

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          vq0: BigInt(e.virtual_quote_reserves),
          vt0: BigInt(e.virtual_token_reserves),
          devBuy: 0n,
          trades: 0,
          buyers: new Set(),
          bought: 0n,
          soldByOthers: 0n,
          bigSellBps: 0n,
          devSold: false,
          lastTradeSlot: e.slot,
          recent: [],
          buysSent: 0,
          peakRq: 0n,
          entryPrice: 0,
          entryRq: 0n,
          enterMode: '',
          sniperDone: false,
          done: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined) continue;
        const sol = BigInt(e.sol_amount);
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        c.recent.push({ slot: e.slot, isBuy: e.is_buy, sol, user: e.user, rq: BigInt(e.real_quote_reserves) });
        if (BigInt(e.real_quote_reserves) > c.peakRq) c.peakRq = BigInt(e.real_quote_reserves);
        const isDev = e.user === c.creator;
        if (e.is_buy) {
          c.bought += sol;
          if (isDev && e.slot === c.createSlot) c.devBuy += sol;
          else if (!isDev) c.buyers.add(e.user);
        } else if (isDev) {
          c.devSold = true;
        } else {
          c.soldByOthers += sol;
          const rqBefore = BigInt(e.real_quote_reserves) + sol;
          if (rqBefore > 0n) {
            const bps = (sol * BPS) / rqBefore;
            if (bps > c.bigSellBps) c.bigSellBps = bps;
          }
        }
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.done = true;
        }
      }
    }
  }

  /** Net lamports bought minus sold and the distinct buyers, over the last flowWindow slots. */
  function flow(c: Coin, slot: number): { net: bigint; buyers: number } {
    const from = slot - P.flowWindow;
    let drop = 0;
    while (drop < c.recent.length && c.recent[drop]!.slot <= from) drop++;
    if (drop > 0) c.recent.splice(0, drop);
    let net = 0n;
    const buyers = new Set<Pubkey>();
    for (const t of c.recent) {
      if (t.isBuy) {
        net += t.sol;
        if (t.user !== c.creator) buyers.add(t.user);
      } else net -= t.sol;
    }
    return { net, buyers: buyers.size };
  }

  function hasPendingBuy(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === 'buy') return true;
    return false;
  }

  function hasPendingSell(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === 'sell') return true;
    return false;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      readEvents(batch);
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint; rq: bigint }>();
      for (const m of batch.marks) marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves), rq: BigInt(m.real_quote_reserves) });
      const pendingMints = new Set<Pubkey>();
      for (const o of state.pending.values()) pendingMints.add(o.order.mint);

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          continue;
        }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && h === undefined) {
          const cc = coins.get(f.mint);
          held.set(f.mint, { openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n, devSoldAtOpen: cc?.devSold ?? false, tookTp1: false, invested: 0n, exiting: false, entryPrice: cc?.entryPrice ?? 0, entryRq: cc?.entryRq ?? 0n, added: false, mode: cc?.enterMode === 'rider' ? 'rider' : 'sniper' });
        }
        // A buy that was rejected or failed never opened a position, so the
        // coin must stay eligible: without this reset a single rejected buy
        // (e.g. the 1% size cap moved against us between decision and fill)
        // permanently blacklists a coin that is still inside its entry window.
        if (f.side === 'buy' && (f.status === 'rejected' || f.status === 'failed') && !held.has(f.mint)) {
          const cc = coins.get(f.mint);
          if (cc !== undefined) {
            cc.buysSent = 0;
            cc.enterMode = '';
          }
        }
      }
      for (const mint of [...selling]) if (!hasPendingSell(state, mint)) selling.delete(mint);
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPendingBuy(state, mint)) held.delete(mint);
      }

      // Exits first.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: state.slot, txPaid: tx, best: 0n, devSoldAtOpen: c?.devSold ?? false, tookTp1: false, invested: pos.cost_lamports, exiting: false, entryPrice: c?.entryPrice ?? 0, entryRq: c?.entryRq ?? 0n, added: false, mode: c?.enterMode === 'rider' ? 'rider' : 'sniper' };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves, rq: cv.real_quote_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        if (value > h.best) h.best = value;
        // Ride mode: a rider entry, or a sniper entry whose reserve reached
        // rideRq — the coin is on a completion trajectory.
        const riding = h.mode === 'rider' || mk.rq >= P.rideRq;
        let exit = false;
        let exitReason = '';
        if (basis > 0n) {
          // Partial take-profit first: bank half at +25%, let the rest run.
          // (Skipped while riding: banking half early measured worse on the
          // completion leg. Revision 2 disables it entirely: tp1PartBps 0.)
          if (!riding && !h.tookTp1 && value * BPS >= basis * (BPS + BigInt(P.tp1Bps))) {
            const part = (pos.token_amount * BigInt(P.tp1PartBps)) / BPS;
            if (part > 0n && part < pos.token_amount) {
              orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 });
              selling.add(mint);
              h.tookTp1 = true;
              h.best = 0n;
              stats.tp1s++;
              continue;
            }
          }
          if (riding) {
            // Rider exits: stop loss plus a wide trailing stop from the best
            // value, armed from the first observation.
            if (value <= basis - (basis * BigInt(Math.round(P.rideSl * 10000))) / BPS) { exit = true; exitReason = 'rideSl'; }
            if (!exit && h.best > 0n && value <= h.best - (h.best * BigInt(Math.round(P.rideTrail * 10000))) / BPS) { exit = true; exitReason = 'rideTrail'; }
          } else {
            if (value * BPS >= basis * (BPS + BigInt(P.tpBps))) { exit = true; exitReason = 'tp'; }
            if (value * BPS <= basis * (BPS - BigInt(P.slBps))) { exit = true; exitReason = 'sl'; }
            if (!exit && h.best * BPS >= basis * (BPS + BigInt(P.trailArmBps)) && value * BPS <= h.best * (BPS - BigInt(P.trailBps))) { exit = true; exitReason = 'trail'; }
          }
        }
        if (!exit && state.slot - h.openedSlot >= (riding ? P.rideMaxHold : P.maxHold)) { exit = true; exitReason = 'hold'; }
        if (c !== undefined) {
          if (!riding && !exit && P.exitOnDevSell && c.devSold && !h.devSoldAtOpen) { exit = true; exitReason = 'devsell'; }
          if (!exit && state.slot - c.lastTradeSlot >= P.staleSlots) { exit = true; exitReason = 'stale'; }
          if (!riding && !exit && c.bigSellBps >= BigInt(P.exitBigSellBps)) { exit = true; exitReason = 'bigsell'; }
          if (riding && !exit) {
            // Reserve fade while riding: the reserve fell below a share of its peak.
            if (c.peakRq > 0n && mk.rq < (c.peakRq * BigInt(Math.round(P.rideFadeRqShare * 10000))) / BPS) { exit = true; exitReason = 'rideFade'; }
          }
        }
        if (exit) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
          selling.add(mint);
          noteExit(exitReason || 'unknown');
          if (c !== undefined) c.done = true;
          continue;
        }
        // Early add: scale into the pop while it is still early.
        if (h.invested < pos.cost_lamports) h.invested = pos.cost_lamports;
        if (!riding && !h.added && h.entryPrice > 0 && state.slot - h.openedSlot <= P.addWindowSlots && !pendingMints.has(mint)) {
          const priceNow = Number(mk.vq) / Number(mk.vt);
          if (priceNow >= h.entryPrice * (1 + P.addMinPriceUp) && mk.rq >= (h.entryRq * BigInt(Math.round((1 + P.addMinRqUp) * 10000))) / BPS) {
            let amount = P.addLamports;
            const sizeCap = (state.maxBuyLamports(mint) * 97n) / 100n;
            if (amount > sizeCap) amount = sizeCap;
            if (amount >= P.minBuyLamports && state.freeCashLamports() - amount - tx >= 0n && orders.length < cap) {
              orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
              h.invested += amount;
              h.added = true;
              pendingMints.add(mint);
            }
          }
        }
        // Pyramid while riding: the reserve keeps climbing toward completion,
        // so add size on fresh reserve highs, up to the ride cap. Revision 2
        // sizes this like the profit engine it is: 2 SOL cap, 0.4 SOL adds.
        if (riding && !pendingMints.has(mint) && h.invested < P.rideMaxPositionLamports && mk.rq >= (c?.peakRq ?? 0n) && mk.rq < P.rideAddRqMax) {
          let amount = P.rideMaxPositionLamports - h.invested;
          if (amount > P.rideAddLamports) amount = P.rideAddLamports;
          const sizeCap = (state.maxBuyLamports(mint) * 97n) / 100n;
          if (amount > sizeCap) amount = sizeCap;
          if (amount >= P.minBuyLamports && state.freeCashLamports() - amount - tx >= 0n && orders.length < cap) {
            orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
            h.invested += amount;
            pendingMints.add(mint);
          }
        }
      }

      // Rider entries first: coins whose reserve is in the completion window
      // (50-80 SOL) with net flow still positive. These get the big stake:
      // the 1% size cap is finally meaningful at this reserve.
      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      let open = state.committedPositionCount();
      let sniperOpen = 0;
      for (const mint of state.positions.keys()) if (coins.get(mint)?.enterMode === 'sniper') sniperOpen++;
      for (const po of state.pending.values()) if (po.order.side === 'buy' && coins.get(po.order.mint)?.enterMode === 'sniper') sniperOpen++;
      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.done || c.complete || c.enterMode !== '') continue;
        if (open >= state.hello.caps.max_open_positions) break;
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        const rq = curve.real_quote_reserves;
        if (rq < P.riderEntryRq) continue;
        // Above the rider window this batch only: reserves can fall back into
        // the 50-80 SOL window, so never mark the coin done here — a
        // permanent mark would kill a later valid rider entry.
        if (rq > P.riderEntryRqMax) continue;
        if (state.positions.has(c.mint) || pendingMints.has(c.mint)) continue;
        if (flow(c, state.slot).net < P.riderMinFlowLamports) continue;
        const sizeCap = (state.maxBuyLamports(c.mint) * 97n) / 100n;
        let amount = P.riderStakeLamports;
        if (amount > sizeCap) amount = sizeCap;
        if (amount < P.minBuyLamports) continue;
        if (free < amount + tx) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
        free -= amount + tx;
        c.buysSent += 1;
        c.enterMode = 'rider';
        c.entryPrice = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        c.entryRq = rq;
        stats.entries++;
        open += 1;
      }

      // Entries: launches only, in first-seen order.
      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.done || c.complete) continue;
        const age = state.slot - c.createSlot;
        if (age > P.maxAge) {
          c.sniperDone = true;
          continue;
        }
        if (age < P.minAge || c.sniperDone) continue;
        if (c.buysSent > 0) continue;
        if (open >= state.hello.caps.max_open_positions || sniperOpen >= P.sniperMaxOpen) continue;
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        if (c.devSold && P.skipDevSold) {
          c.sniperDone = true;
          continue;
        }
        // Rug filter: real SOL in range, creator not over-invested, real buyers, no dump yet.
        const rq = curve.real_quote_reserves;
        if (rq < P.minRealSol || rq > P.maxRealSol) continue;
        if (c.devBuy > P.maxDevBuy || c.devBuy < P.minDevBuy) continue;
        if (c.trades < P.minTrades || c.buyers.size < P.minBuyers || c.buyers.size > P.maxBuyers) continue;
        if (c.bought > 0n && c.soldByOthers * BPS > c.bought * BigInt(P.maxSellRatioBps)) continue;
        if (c.bigSellBps > BigInt(P.maxBigSellBps)) continue;
        const vq = curve.virtual_quote_reserves;
        const vt = curve.virtual_token_reserves;
        const runup = (vq * c.vt0 * BPS) / (vt * c.vq0);
        if (runup > BigInt(P.maxRunupBps) || runup < BigInt(P.minRunupBps)) continue;
        const fl = flow(c, state.slot);
        if (fl.net < P.minFlowLamports || fl.buyers < P.minRecentBuyers) continue;
        const maxBuy = state.maxBuyLamports(c.mint);
        const amount = stake < maxBuy ? stake : maxBuy;
        if (amount < minBuy) continue;
        if (free < amount + tx) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
        free -= amount + tx;
        c.buysSent += 1;
        c.enterMode = 'sniper';
        c.entryPrice = Number(vq) / Number(vt);
        c.entryRq = rq;
        stats.entries++;
        sniperOpen++;
        open += 1;
      }
      return orders;
    },
    stats,
  };
}
