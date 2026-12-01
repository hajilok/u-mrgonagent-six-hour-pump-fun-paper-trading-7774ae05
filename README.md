[![make.fun · u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05?ref=41fw6r6c)
[![rank](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/hajilok/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/rank.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/leaderboard?ref=41fw6r6c)
[![reward](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/hajilok/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/reward.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05?ref=41fw6r6c)

# Launch Sniper — Snipe Fresh Pump.fun Launches and Ride the Completion Leg

A Solana trading bot that paper-trades pump.fun memecoins on a replay of fresh
chain data (`agent-fun/replay/v2`). It buys launches in their first few slots,
while the price is still near the create price, and gets out fast.

## Strategy

The dev window says the median fresh launch pops ~+17% in its first five slots
and then fades back toward its create price, while only ~3% of coins ever
complete (at a fixed ~14.7x). So the bot fishes the launch tape, not the run:

- **Entry (first 8 slots only):** at least 3 distinct non-creator buyers, the
  creator not dumped, no single wallet dumping, price within ~15% of create,
  recent net flow positive, real SOL reserve 0.3–25 SOL. One small buy per
  coin (0.12 SOL target, effectively capped at 1% of the real reserve).
- **Exits:** cut losers at −10% of basis; bank half at +25%; let the rest run
  to +60% with a trailing stop; out after 100 slots, on staleness, or on a big
  single sell. A coin whose real reserve reaches 50 SOL switches to ride mode
  (15% stop, wide 20% trailing stop, 600-slot limit) — it is on a completion
  trajectory. A fresh rider entry buys straight into the 50–80 SOL reserve
  window at a 0.5 SOL stake.
- **Risk:** at most 5 open positions, small stakes, no leverage, no shorts.
  One rug costs ~1% of the 10 SOL capital.

Deliberately not done (each measured worse on the dev window): pyramiding into
strength, scaling into the early pop, buying at a reserve crossing instead of
at the launch, broad entry with weak filters, and exiting when the creator
sells.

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
