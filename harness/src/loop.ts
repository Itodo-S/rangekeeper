import type { Hash } from "viem";
import {
  addr,
  base,
  baseBlockTimeMs,
  decodeReactive,
  decodeTryout,
  decodeVault,
  harnessWallet,
  lasnaBlockTimeMs,
  reactive,
  rangekeeperTryoutAbi,
  rangekeeperVaultAbi,
  waitForLog,
} from "./common.js";

export type Outcome = "rebalanced" | "skipped" | "parked" | "no-request" | "no-callback";

export interface LoopRecord {
  positionId: string;
  direction: "up" | "down";
  outcome: Outcome;
  swap: { tx: Hash; block: string; timeMs: number; fromTick: number; toTick: number };
  reaction?: { tx: Hash; block: string; timeMs: number; tick: number };
  callback?: {
    tx: Hash;
    block: string;
    timeMs: number;
    newLower?: number;
    newUpper?: number;
    fees0?: string;
    fees1?: string;
    gasUsed?: string;
  };
  /** Base clock: callback block time minus swap block time (ms resolution on Base Sepolia). */
  loopMs?: number;
}

export async function openPosition(minDwell: number): Promise<{ positionId: bigint; tx: Hash; lower: number; upper: number }> {
  const w = harnessWallet();
  const tx = await w.writeContract({
    address: addr.tryout,
    abi: rangekeeperTryoutAbi,
    functionName: "openDemoPosition",
    args: [minDwell],
  });
  const r = await base.waitForTransactionReceipt({ hash: tx });
  if (r.status !== "success") throw new Error(`openDemoPosition reverted: ${tx}`);
  const ev = decodeTryout(r.logs).find((l) => l.eventName === "DemoOpened");
  if (!ev || ev.eventName !== "DemoOpened") throw new Error("DemoOpened not found");
  return {
    positionId: ev.args.positionId!,
    tx,
    lower: Number(ev.args.lower),
    upper: Number(ev.args.upper),
  };
}

export async function nudge(up: boolean, ticks: number) {
  const w = harnessWallet();
  const tx = await w.writeContract({
    address: addr.tryout,
    abi: rangekeeperTryoutAbi,
    functionName: "nudge",
    args: [up, ticks],
  });
  const r = await base.waitForTransactionReceipt({ hash: tx, pollingInterval: 200 });
  if (r.status !== "success") throw new Error(`nudge reverted: ${tx}`);
  const ev = decodeTryout(r.logs).find((l) => l.eventName === "Nudged");
  const fromTick = ev && ev.eventName === "Nudged" ? Number(ev.args.fromTick) : NaN;
  const toTick = ev && ev.eventName === "Nudged" ? Number(ev.args.toTick) : NaN;
  return { tx, receipt: r, fromTick, toTick };
}

export async function disarm(positionId: bigint): Promise<Hash> {
  const w = harnessWallet();
  const tx = await w.writeContract({
    address: addr.vault,
    abi: rangekeeperVaultAbi,
    functionName: "disarm",
    args: [positionId],
  });
  await base.waitForTransactionReceipt({ hash: tx });
  return tx;
}

/**
 * Disarm every still-active position this harness wallet owns, so leftovers from an earlier
 * run don't react to this run's nudges (all demo positions share one pool).
 */
export async function disarmLeftovers(): Promise<bigint[]> {
  const me = harnessWallet().account.address.toLowerCase();
  // `nextPositionId` is the id most recently assigned (the vault does `++nextPositionId`).
  const last = await base.readContract({ address: addr.vault, abi: rangekeeperVaultAbi, functionName: "nextPositionId" });
  const done: bigint[] = [];
  for (let id = 1n; id <= last; id++) {
    const p = await base.readContract({ address: addr.vault, abi: rangekeeperVaultAbi, functionName: "getPosition", args: [id] });
    if (p.active && p.owner.toLowerCase() === me) {
      await disarm(id);
      done.push(id);
    }
  }
  return done;
}

/**
 * One full loop: push the price out of range on Base, then follow it through Lasna and back.
 * `expectRequest = false` is for refusal runs, where no callback should be requested.
 */
export async function runLoop(
  positionId: bigint,
  up: boolean,
  ticks = 300,
  opts: { timeoutMs?: number; expectRequest?: boolean } = {},
): Promise<LoopRecord> {
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const lasnaFrom = await reactive.getBlockNumber();

  const n = await nudge(up, ticks);
  const swapBlock = n.receipt.blockNumber;
  const rec: LoopRecord = {
    positionId: positionId.toString(),
    direction: up ? "up" : "down",
    outcome: "no-request",
    swap: {
      tx: n.tx,
      block: swapBlock.toString(),
      timeMs: await baseBlockTimeMs(swapBlock),
      fromTick: n.fromTick,
      toTick: n.toTick,
    },
  };

  // Hop 2: the reactive contract asks for a rebalance on Lasna.
  const requested = await waitForLog(
    reactive,
    { address: addr.reactive, fromBlock: lasnaFrom },
    (logs) =>
      // Lasna's RPC can report a stale head, so the window may still hold the previous loop's
      // request: insist on the one that carries this swap's tick.
      decodeReactive(logs).find(
        (l) => l.eventName === "RebalanceRequested" && l.args.positionId === positionId && l.args.tick === n.toTick,
      ),
    opts.expectRequest === false ? 30_000 : timeoutMs,
  );
  if (!requested || requested.eventName !== "RebalanceRequested") return rec;

  rec.reaction = {
    tx: requested.transactionHash!,
    block: requested.blockNumber!.toString(),
    timeMs: await lasnaBlockTimeMs(requested.blockNumber!),
    tick: Number(requested.args.tick),
  };
  rec.outcome = "no-callback";

  // Hop 3: the callback lands in the vault on Base.
  const answered = await waitForLog(
    base,
    { address: addr.vault, fromBlock: swapBlock },
    (logs) =>
      decodeVault(logs).find(
        (l) =>
          (l.eventName === "Rebalanced" || l.eventName === "RebalanceSkipped" || l.eventName === "Parked") &&
          l.args.positionId === positionId,
      ),
    timeoutMs,
  );
  if (!answered) return rec;

  const cbBlock = answered.blockNumber!;
  const receipt = await base.getTransactionReceipt({ hash: answered.transactionHash! });
  rec.callback = {
    tx: answered.transactionHash!,
    block: cbBlock.toString(),
    timeMs: await baseBlockTimeMs(cbBlock),
    gasUsed: receipt.gasUsed.toString(),
  };
  if (answered.eventName === "Rebalanced") {
    rec.outcome = "rebalanced";
    rec.callback.newLower = Number(answered.args.tickLower);
    rec.callback.newUpper = Number(answered.args.tickUpper);
    rec.callback.fees0 = answered.args.fees0?.toString();
    rec.callback.fees1 = answered.args.fees1?.toString();
  } else {
    rec.outcome = answered.eventName === "Parked" ? "parked" : "skipped";
  }
  rec.loopMs = rec.callback.timeMs - rec.swap.timeMs;
  return rec;
}
