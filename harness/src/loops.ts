// Measured loops: `npm run loops -- 20`
// Every loop: nudge the demo pool out of range on Base Sepolia → RangekeeperReactive asks for a
// rebalance on Lasna → the vault re-centres on Base Sepolia. All hashes and timings go to ../loops.json.
//
// Demo positions may rebalance 10 times a day, so each position runs 10 loops, then takes an 11th
// nudge that must be refused on-chain (BudgetExhausted on Lasna, no callback), then is disarmed.
import { writeFileSync } from "node:fs";
import { formatEther, type Hash } from "viem";
import {
  addr,
  base,
  explorer,
  harnessWallet,
  median,
  percentile,
  reactive,
  sleep,
} from "./common.js";
import { disarm, disarmLeftovers, nudge, openPosition, runLoop, type LoopRecord } from "./loop.js";
import { reactiveEventsFor, waitForWatch } from "./watch.js";

const leftovers = await disarmLeftovers();
if (leftovers.length) console.log(`disarmed leftover positions: ${leftovers.map((i) => "#" + i).join(", ")}`);

const N = Number(process.argv[2] ?? 20);
const PER_POSITION = 10; // = RangekeeperTryout.DEMO_MAX_PER_DAY
const TICKS = 300;

const w = harnessWallet();
const before = {
  reactive: await reactive.getBalance({ address: addr.reactive }),
  vault: await base.getBalance({ address: addr.vault }),
  harness: await base.getBalance({ address: w.account.address }),
};

const loops: LoopRecord[] = [];
const budgetRefusals: { positionId: string; nudgeTx: Hash; budgetExhaustedTx?: Hash; requested: boolean }[] = [];
const positions: { positionId: string; openTx: Hash; watchTx?: Hash; disarmTx?: Hash }[] = [];

let positionId = 0n;
let up = true;

async function finishPosition() {
  if (positionId === 0n) return;
  // The 11th move of the day must be refused. Start after the 10th request's own block: Lasna's
  // RPC can report a stale head, which would let that earlier request into the window.
  const head = await reactive.getBlockNumber();
  const lastRequest = [...loops].reverse().find((l) => l.positionId === positionId.toString() && l.reaction);
  const after10th = lastRequest ? BigInt(lastRequest.reaction!.block) + 1n : 0n;
  const lasnaFrom = head > after10th ? head : after10th;
  const n = await nudge(up, TICKS);
  up = !up;
  const evs = await reactiveEventsFor(positionId, lasnaFrom, 25_000);
  const exhausted = evs.find((e) => e.name === "BudgetExhausted");
  const requested = evs.some((e) => e.name === "RebalanceRequested");
  budgetRefusals.push({ positionId: positionId.toString(), nudgeTx: n.tx, budgetExhaustedTx: exhausted?.tx, requested });
  console.log(
    `   budget check #${positionId}: ${exhausted && !requested ? "REFUSED as expected" : "UNEXPECTED"}  ${explorer.base(n.tx)}` +
      (exhausted ? `  ${explorer.lasna(exhausted.tx)}` : ""),
  );

  const tx = await disarm(positionId);
  positions[positions.length - 1].disarmTx = tx;
  console.log(`   disarmed #${positionId}  ${explorer.base(tx)}`);
}

for (let i = 0; i < N; i++) {
  if (i % PER_POSITION === 0) {
    await finishPosition();
    const lasnaFrom = await reactive.getBlockNumber();
    const opened = await openPosition(0);
    positionId = opened.positionId;
    const watchTx = await waitForWatch(positionId, lasnaFrom);
    positions.push({ positionId: positionId.toString(), openTx: opened.tx, watchTx });
    console.log(`== position #${positionId} [${opened.lower}, ${opened.upper})  watched on Lasna: ${watchTx ? "yes" : "NO"}`);
    if (!watchTx) throw new Error("reactive contract never picked up the position");
  }

  const rec = await runLoop(positionId, up, TICKS);
  up = !up;
  loops.push(rec);
  console.log(
    `${String(i + 1).padStart(3)}. #${rec.positionId} ${rec.direction.padEnd(4)} ${rec.outcome.padEnd(11)} ` +
      `loop ${rec.loopMs ?? "-"} ms  gas ${rec.callback?.gasUsed ?? "-"}`,
  );
  await sleep(2_000);
}
await finishPosition();

const after = {
  reactive: await reactive.getBalance({ address: addr.reactive }),
  vault: await base.getBalance({ address: addr.vault }),
  harness: await base.getBalance({ address: w.account.address }),
};

const ok = loops.filter((l) => l.outcome === "rebalanced");
const loopMs = ok.map((l) => l.loopMs!);
const summary = {
  loops: loops.length,
  rebalanced: ok.length,
  loopMedianMs: loopMs.length ? median(loopMs) : null,
  loopP90Ms: loopMs.length ? percentile(loopMs, 90) : null,
  loopMinMs: loopMs.length ? Math.min(...loopMs) : null,
  loopMaxMs: loopMs.length ? Math.max(...loopMs) : null,
  callbackGasMedian: ok.length ? median(ok.map((l) => Number(l.callback!.gasUsed))) : null,
  budgetRefusals: budgetRefusals.filter((b) => b.budgetExhaustedTx && !b.requested).length,
  costs: {
    lreactSpentByReactive: formatEther(before.reactive - after.reactive),
    ethSpentByVaultOnCallbacks: formatEther(before.vault - after.vault),
    ethSpentByHarnessOnGas: formatEther(before.harness - after.harness),
  },
};

const out = {
  generatedAt: new Date().toISOString(),
  note: "loopMs = callback block time - swap block time, both on Base Sepolia (timestampMs, ~200 ms blocks). The Lasna hop is not timed: its stamps are whole seconds and not synchronised with Base.",
  addresses: addr,
  summary,
  positions,
  budgetRefusals,
  loops,
};
const file = new URL("../../loops.json", import.meta.url);
writeFileSync(file, JSON.stringify(out, null, 2));
console.log();
console.log(JSON.stringify(summary, null, 2));
console.log(`wrote ${file.pathname}`);
