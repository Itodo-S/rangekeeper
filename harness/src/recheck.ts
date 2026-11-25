// Re-derive the Lasna hops in loops.json from chain logs: `npm run recheck`. Sends no transactions.
//
// Why: the first run matched "the next RebalanceRequested for this position since the current Lasna
// head", but the RPC's head can be stale, so some loops picked up the previous loop's request. Each
// request carries its running count for the day and the tick it saw, so the right one is unambiguous:
// the k-th loop of a position is the request with requestsToday = k, and its tick equals the swap's.
import { readFileSync, writeFileSync } from "node:fs";
import { addr, decodeReactive, lasnaBlockTimeMs, reactive } from "./common.js";

const file = new URL("../../loops.json", import.meta.url);
const d = JSON.parse(readFileSync(file, "utf8"));
const blocks: number[] = d.loops.map((l: any) => Number(l.reaction.block));
const head = await reactive.getBlockNumber();
const to = BigInt(Math.max(...blocks) + 400);
const logs = await reactive.getLogs({
  address: addr.reactive,
  fromBlock: BigInt(Math.min(...blocks) - 200),
  toBlock: to < head ? to : head,
});
const events = decodeReactive(logs);

const nth: Record<string, number> = {};
const corrected: number[] = [];
for (const [i, l] of d.loops.entries()) {
  const k = (nth[l.positionId] = (nth[l.positionId] ?? 0) + 1);
  const hit = events.find(
    (e) => e.eventName === "RebalanceRequested" && e.args.positionId?.toString() === l.positionId && e.args.requestsToday === k,
  );
  if (!hit || hit.eventName !== "RebalanceRequested") throw new Error(`loop ${i + 1}: request ${k} of #${l.positionId} not found`);
  if (hit.args.tick !== l.swap.toTick) throw new Error(`loop ${i + 1}: request tick ${hit.args.tick} != swap tick ${l.swap.toTick}`);
  if (hit.transactionHash !== l.reaction.tx) corrected.push(i + 1);
  l.reaction = {
    tx: hit.transactionHash,
    block: hit.blockNumber!.toString(),
    timeMs: await lasnaBlockTimeMs(hit.blockNumber!),
    tick: hit.args.tick,
  };
  delete l.reactionMs;
}

for (const b of d.budgetRefusals) {
  const mine = events.filter((e) => (e.args as any)?.positionId?.toString() === b.positionId);
  const exhausted = mine.find((e) => e.eventName === "BudgetExhausted");
  const reqs = mine.filter((e) => e.eventName === "RebalanceRequested");
  b.budgetExhaustedTx = exhausted?.transactionHash;
  // Any request at or after the block that refused would mean the guard leaked.
  b.requested = !!exhausted && reqs.some((r) => r.blockNumber! >= exhausted.blockNumber!);
  b.requestsThatDay = reqs.length;
}

delete d.summary.reactionBoundMedianMs;
delete d.summary.reactionBoundP90Ms;
d.summary.budgetRefusals = d.budgetRefusals.filter((b: any) => b.budgetExhaustedTx && !b.requested).length;
d.note =
  "loopMs = callback block time - swap block time, both on Base Sepolia (timestampMs, ~200 ms blocks). The Lasna hop is not timed: its stamps are whole seconds and not synchronised with Base.";
d.recheck = {
  at: new Date().toISOString(),
  what: "Lasna hops and budget refusals re-derived from chain logs (src/recheck.ts). Loop times, callbacks and gas are as first measured.",
  // Accumulate, so a second recheck cannot erase the record of what the first one fixed.
  loopsWithCorrectedReactionTx: [...new Set([...(d.recheck?.loopsWithCorrectedReactionTx ?? []), ...corrected])].sort((a: number, b: number) => a - b),
};
writeFileSync(file, JSON.stringify(d, null, 2));
console.log("corrected reaction tx in loops:", corrected.join(", ") || "none");
console.log("distinct reaction txs:", new Set(d.loops.map((l: any) => l.reaction.tx)).size, "of", d.loops.length);
console.log("budget refusals:", JSON.stringify(d.budgetRefusals.map((b: any) => ({ id: b.positionId, requestsThatDay: b.requestsThatDay, leaked: b.requested }))));
