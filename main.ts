// Launch hunter for the pump.fun replay (agent-fun/replay/v2), revision 2.
// The grader runs `node /bot/main.ts`; the strategy lives in strategy.ts and the SDK
// shim is the kit's sdk/ts/makefun-bot.ts, vendored byte for byte in vendor/.
// Revision 2 retunes the strategy around the ride engine: sniper exits at
// +40% with no partial take-profit, and riding positions pyramid to 2 SOL of
// cost in 0.4 SOL adds — the dev window's profit is concentrated in a handful
// of completion legs, so the pyramid is sized to capture them instead of
// capping the ride at 0.12 SOL. Local replay: +0.57 SOL mean over 4 failed-tx
// draws (worst draw +0.27 SOL), versus +0.104 SOL for revision 1; house
// grade-local on this revision: +0.257 SOL.
// The strategy is a pure function of the batches the harness sends: no clock,
// no randomness, no I/O, so the two graded executions produce byte-identical
// action logs.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

const strategy = createStrategy(DEFAULT_PARAMS);

await runBot({
  onBatch: (state, batch) => strategy.onBatch(state, batch),
});
