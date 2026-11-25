// On-chain proofs of the decision logic: `npm run proofs`
//  1. Wick: price leaves and returns before the dwell time. The reactive contract logs OutOfRange,
//     starts its Cron clock, logs BackInRange, stops the clock, and never asks for a callback.
//  2. Patient move: price leaves and stays. Nothing happens until the dwell has passed; then a Cron
//     tick (no swap needed) makes the reactive contract request the rebalance, and the vault re-centres.
//  3. Not the callback proxy: anyone else calling vault.rebalance() reverts on-chain.
// (The daily-budget refusal is produced by `npm run loops`.)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { encodeFunctionData, type Hash } from "viem";
import {
  addr,
  base,
  decodeVault,
  explorer,
  harnessWallet,
  lasnaBlockTimeMs,
  baseBlockTimeMs,
  rangekeeperVaultAbi,
  reactive,
  sleep,
  waitForLog,
} from "./common.js";
import { disarm, disarmLeftovers, nudge, openPosition } from "./loop.js";
import { reactiveEventsFor, waitForWatch, type ReactiveEvent } from "./watch.js";

const leftovers = await disarmLeftovers();
if (leftovers.length) console.log(`disarmed leftover positions: ${leftovers.map((i) => "#" + i).join(", ")}`);

const w = harnessWallet();
const file = new URL("../../proofs.json", import.meta.url);

// `npm run proofs` runs all three; `npm run proofs -- dwell` (or wick / proxy) re-runs just those
// and merges them into the existing proofs.json.
const ALL = ["wick", "dwell", "proxy"] as const;
const picked = process.argv.slice(2);
const run = (name: (typeof ALL)[number]) => picked.length === 0 || picked.includes(name);
const result: Record<string, unknown> =
  picked.length && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
result.generatedAt = new Date().toISOString();
result.addresses = addr;
const show = (evs: ReactiveEvent[], tag: string) =>
  evs.forEach((e) => console.log(`${tag}   Lasna ${e.name.padEnd(18)} ${explorer.lasna(e.tx)}`));
const ser = (evs: ReactiveEvent[]) => evs.map((e) => ({ name: e.name, tx: e.tx, block: e.block.toString() }));

async function armed(dwell: number) {
  const from = await reactive.getBlockNumber();
  const opened = await openPosition(dwell);
  const watchTx = await waitForWatch(opened.positionId, from);
  if (!watchTx) throw new Error(`position #${opened.positionId} never reached Lasna`);
  return opened;
}

// 1. Wick ---------------------------------------------------------------------------------------
if (run("wick")) {
  const DWELL = 60;
  const p = await armed(DWELL);
  console.log(`wick: position #${p.positionId} armed with a ${DWELL} s dwell  ${explorer.base(p.tx)}`);

  const from = await reactive.getBlockNumber();
  const out = await nudge(true, 300);
  console.log(`wick: price pushed out    ${explorer.base(out.tx)}`);
  await sleep(10_000);
  const back = await nudge(false, 300);
  console.log(`wick: price back in 10 s  ${explorer.base(back.tx)}`);

  // Keep watching well past the dwell, to show nothing fires later either.
  const evs = await reactiveEventsFor(p.positionId, from, (DWELL + 30) * 1000);
  show(evs, "wick:");
  const names = evs.map((e) => e.name);
  const passed =
    names.includes("OutOfRange") &&
    names.includes("BackInRange") &&
    names.includes("CronStopped") &&
    !names.includes("RebalanceRequested");
  console.log(`wick: ${passed ? "PASS: absorbed, no callback, clock released" : "FAIL"}`);

  const disarmTx = await disarm(p.positionId);
  result.wick = { positionId: p.positionId.toString(), dwellSeconds: DWELL, openTx: p.tx, outTx: out.tx, backTx: back.tx, reactiveEvents: ser(evs), disarmTx, passed };
}

// 2. Patient move ------------------------------------------------------------------------------
if (run("dwell")) {
  const DWELL = 30;
  const p = await armed(DWELL);
  console.log(`dwell: position #${p.positionId} armed with a ${DWELL} s dwell  ${explorer.base(p.tx)}`);

  const from = await reactive.getBlockNumber();
  const out = await nudge(true, 300);
  const outMs = await baseBlockTimeMs(out.receipt.blockNumber);
  console.log(`dwell: price pushed out and left there  ${explorer.base(out.tx)}`);

  const evs = await reactiveEventsFor(p.positionId, from, 150_000, (e) => e.name === "RangeUpdated");
  show(evs, "dwell:");
  const requested = evs.find((e) => e.name === "RebalanceRequested");
  const outOfRange = evs.find((e) => e.name === "OutOfRange");

  const rebalanced = await waitForLog(
    base,
    { address: addr.vault, fromBlock: out.receipt.blockNumber },
    (logs) => decodeVault(logs).find((l) => l.eventName === "Rebalanced" && l.args.positionId === p.positionId),
    30_000,
  );
  // The contract measures the dwell on Lasna's clock: from the block that saw the price leave
  // (OutOfRange) to the block that asked for the rebalance. That is the number the rule is about.
  const outLasnaMs = outOfRange ? await lasnaBlockTimeMs(outOfRange.block) : undefined;
  const reqLasnaMs = requested ? await lasnaBlockTimeMs(requested.block) : undefined;
  const dwellOnLasnaMs = outLasnaMs !== undefined && reqLasnaMs !== undefined ? reqLasnaMs - outLasnaMs : undefined;
  // Cross-chain view (Base swap in ms → Lasna request stamped in whole seconds): context only,
  // since a Lasna block stamped T was made anywhere in [T, T+1 s).
  const waitedMs = reqLasnaMs !== undefined ? reqLasnaMs - outMs : undefined;
  // Requested by a Cron reaction rather than by the swap's own reaction:
  const byCron = !!requested && !!outOfRange && requested.tx !== outOfRange.tx;
  const passed = !!requested && !!rebalanced && byCron && (dwellOnLasnaMs ?? 0) >= DWELL * 1000;
  if (rebalanced) console.log(`dwell:   Base  Rebalanced          ${explorer.base(rebalanced.transactionHash!)}`);
  console.log(
    `dwell: ${passed ? "PASS" : "FAIL"}: requested ${dwellOnLasnaMs !== undefined ? dwellOnLasnaMs / 1000 + " s" : "never"} after OutOfRange on Lasna's clock (dwell ${DWELL} s), ${byCron ? "on a Cron tick" : "not by Cron"}` +
      (waitedMs !== undefined ? `; ${(waitedMs / 1000).toFixed(1)}–${((waitedMs + 1000) / 1000).toFixed(1)} s after the Base swap` : ""),
  );

  const disarmTx = await disarm(p.positionId);
  result.dwell = {
    positionId: p.positionId.toString(),
    dwellSeconds: DWELL,
    openTx: p.tx,
    outTx: out.tx,
    reactiveEvents: ser(evs),
    rebalancedTx: rebalanced?.transactionHash,
    dwellOnLasnaMs,
    requestedAfterBaseSwapMs: waitedMs,
    requestedByCron: byCron,
    disarmTx,
    passed,
  };
}

// 3. Not the callback proxy ---------------------------------------------------------------------
if (run("proxy")) {
  const p = await armed(0);
  // Pass our own address as the "reactive sender" and call directly. Explicit gas skips estimation,
  // so the revert happens on-chain where anyone can inspect it.
  const tx: Hash = await w.sendTransaction({
    to: addr.vault,
    data: encodeFunctionData({
      abi: rangekeeperVaultAbi,
      functionName: "rebalance",
      args: [w.account.address, p.positionId, 0],
    }),
    gas: 150_000n,
  });
  const r = await base.waitForTransactionReceipt({ hash: tx });
  const passed = r.status === "reverted";
  console.log(`proxy: direct rebalance() call ${r.status}  ${explorer.base(tx)}  ${passed ? "PASS" : "FAIL"}`);
  const disarmTx = await disarm(p.positionId);
  result.notProxy = { positionId: p.positionId.toString(), tx, status: r.status, disarmTx, passed };
}

writeFileSync(file, JSON.stringify(result, null, 2));
console.log(`wrote ${file.pathname}`);
