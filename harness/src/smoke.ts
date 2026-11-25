// Day-5 gate: one real loop, Base Sepolia → Lasna → Base Sepolia, with every hash printed.
import { explorer, reactive } from "./common.js";
import { disarm, openPosition, runLoop } from "./loop.js";
import { waitForWatch } from "./watch.js";

const lasnaFrom = await reactive.getBlockNumber();
const opened = await openPosition(0);
console.log(`0. opened position #${opened.positionId}  range [${opened.lower}, ${opened.upper})  ${explorer.base(opened.tx)}`);

const watchTx = await waitForWatch(opened.positionId, lasnaFrom);
if (!watchTx) {
  console.log("Lasna never reacted to Armed: check the vault subscriptions and the reactive contract's lREACT balance.");
  process.exit(1);
}
console.log(`   Lasna picked it up                         ${explorer.lasna(watchTx)}`);

const rec = await runLoop(opened.positionId, true, 300);
console.log(`1. swap      ${explorer.base(rec.swap.tx)}  tick ${rec.swap.fromTick} → ${rec.swap.toTick}`);
if (rec.reaction) console.log(`2. reaction  ${explorer.lasna(rec.reaction.tx)}  (Lasna block ${rec.reaction.block})`);
if (rec.callback)
  console.log(
    `3. callback  ${explorer.base(rec.callback.tx)}  (+${rec.loopMs} ms, ${rec.outcome}, new range [${rec.callback.newLower}, ${rec.callback.newUpper}), gas ${rec.callback.gasUsed})`,
  );
console.log(`outcome: ${rec.outcome}`);
console.log(`disarmed #${opened.positionId}  ${explorer.base(await disarm(opened.positionId))}`);
if (rec.outcome !== "rebalanced") process.exitCode = 1;
