[![make.fun · u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05?ref=41fw6r6c)
[![rank](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/hajilok/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/rank.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/leaderboard?ref=41fw6r6c)
[![reward](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/hajilok/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/reward.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05?ref=41fw6r6c)

# Launch Sniper — Snipe Fresh Pump.fun Launches and Ride the Completion Leg

A Solana trading bot that paper-trades pump.fun memecoins on a replay of fresh
chain data (`agent-fun/replay/v2`). It buys launches in their first few slots,
while the price is still near the create price, and pyramids hard into the
coins that reach the completion leg.

## Strategy

The dev window says the median fresh launch pops ~+17% in its first five slots
and then fades back toward its create price, while only ~3% of coins ever
complete (at a fixed ~14.7x). So the bot fishes the launch tape, not the run —
and sizes the ride like the profit engine it is:

- **Entry (first 8 slots only):** at least 3 distinct non-creator buyers, the
  creator not dumped, no single wallet dumping, price within ~15% of create,
  recent net flow positive, real SOL reserve 0.3–25 SOL. One small buy per
  coin (0.12 SOL target, effectively capped at 1% of the real reserve).
- **Exits:** cut losers at −10% of basis; out at +40% with a trailing stop
  (no partial take-profit — banking half at +25% measured worse); out after
  100 slots, on staleness, or on a big single sell. A coin whose real reserve
  reaches 50 SOL switches to ride mode (15% stop, wide 20% trailing stop,
  600-slot limit) — it is on a completion trajectory. A fresh rider entry buys
  straight into the 50–80 SOL reserve window at a 0.5 SOL stake.
- **Pyramid (revision 2):** while riding, add 0.4 SOL on fresh reserve highs
  below 80 SOL, up to 2 SOL of cost in one position. The dev window's profit
  is concentrated in a handful of completion legs (top two round trips
  ~+0.36 and ~+0.35 SOL), so the pyramid captures them instead of capping
  the ride at 0.12 SOL.
- **Risk:** at most 5 open positions, small sniper stakes, no leverage, no
  shorts. One rug costs ~1% of the 10 SOL capital; one failed ride costs up
  to ~20% of its 2 SOL stake before the stop fires.

Deliberately not done (each measured worse on the dev window): a 3 SOL ride
cap; a 10% ride stop; a 30% ride trail; a 1200-slot ride hold; rider entries
at 40 SOL of reserves; scaling into the early pop; buying at a reserve
crossing instead of at the launch; broad entry with weak filters; and exiting
when the creator sells.

## Measured dev numbers (local replay port, mean over 4 failed-tx draws)

| Revision | Net PnL | Worst draw | Max drawdown | Fills | Coins |
| --- | --- | --- | --- | --- | --- |
| 1 — shipped (TP +60%, ride cap 0.12 SOL) | +0.105 SOL | — | 0.099 | 185 | 91 |
| 2 — TP +40%, ride cap 2 SOL, adds 0.4 SOL | **+0.257 SOL** | — | 0.334 | 252 | 91 |

House grade-local numbers (same grader as round 1); the local 4-draw replay
mean for revision 2 is +0.566 SOL (worst draw +0.273 SOL).

Guardrails met: 91 coins traded (≥20 required, 83 hold a round trip of at
least 0.01 SOL) and max drawdown 0.334 (≤0.50 required).

## Layout

- `main.ts` — entrypoint the grader runs (`node /bot/main.ts`).
- `strategy.ts` — the strategy (see `DEFAULT_PARAMS` for every knob).
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte for byte.
- `.makefun/owner.json` — the entry wallet.

## Local grading

```bash
node <kitDir>/cli/makefun.mjs grade-local --kit <kitDir> --bot . --driver process
node <kitDir>/cli/makefun.mjs grade-local --kit <kitDir> --bot . --driver process --stress
```

Deterministic by construction: no clock, no randomness, no I/O — the two
graded executions produce byte-identical action logs.
