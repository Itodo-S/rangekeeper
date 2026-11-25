import type { Hash } from "viem";

import { addr, base, baseBlockTimeMs, decodeReactive, decodeVault, getLogsSince, lasnaBlockTimeMs } from "./chain";

export type LoopStatus = "tracking" | "rebalanced" | "absorbed" | "refused" | "skipped" | "parked" | "superseded" | "timeout";

/** One push of the price, followed across both chains. Keyed by the swap's hash. */
export interface Loop {
  swap: { tx: Hash; ms: number; fromTick: number; toTick: number };
  outOfRange?: { tx: Hash; ms: number };
  requested?: { tx: Hash; ms: number; requestsToday: number };
  budget?: { tx: Hash };
  backInRange?: { tx: Hash };
  callback?: { tx: Hash; ms: number; lower: number; upper: number; fees0: bigint; fees1: bigint; gas: bigint };
  skipped?: { tx: Hash; reason: number };
  parked?: { tx: Hash };
  status: LoopStatus;
}

const POLL_MS = 1_500;
const TIMEOUT_MS = 4 * 60_000;
const ONE = BigInt(1);

/**
 * Follow a swap until the loop ends: re-centred, declined, refused, or absorbed as a wick.
 * `seen` is shared between loops: Lasna's RPC can report a stale head, so a new loop's window may
 * still hold the previous loop's logs. Each Lasna log belongs to the first loop that handles it.
 */
export async function trackLoop(
  loop: Loop,
  opts: { positionId: bigint; baseFrom: bigint; lasnaFrom: bigint; dwell: number; seen: Set<string>; signal: AbortSignal },
  onChange: (loop: Loop) => void,
): Promise<void> {
  let cur = loop;
  const set = (patch: Partial<Loop>) => {
    cur = { ...cur, ...patch };
    if (!opts.signal.aborted) onChange(cur);
  };
  let baseFrom = opts.baseFrom;
  let lasnaFrom = opts.lasnaFrom;
  const deadline = Date.now() + TIMEOUT_MS;

  while (!opts.signal.aborted && Date.now() < deadline) {
    try {
      const [b, l] = await Promise.all([getLogsSince("base", addr.vault, baseFrom), getLogsSince("lasna", addr.reactive, lasnaFrom)]);
      if (opts.signal.aborted) return;
      const handled: string[] = [];

      for (const e of decodeReactive(l.logs)) {
        const logKey = `${e.transactionHash}:${e.logIndex}`;
        if ((e.args as { positionId?: bigint } | undefined)?.positionId !== opts.positionId || opts.seen.has(logKey)) continue;
        handled.push(logKey);
        const tx = e.transactionHash!;
        if (e.eventName === "OutOfRange") {
          set({ outOfRange: { tx, ms: await lasnaBlockTimeMs(e.blockNumber!) } });
        } else if (e.eventName === "RebalanceRequested") {
          // With no dwell, the request comes from this swap's own reaction and carries its tick.
          if (opts.dwell === 0 && e.args.tick !== cur.swap.toTick) continue;
          set({ requested: { tx, ms: await lasnaBlockTimeMs(e.blockNumber!), requestsToday: e.args.requestsToday } });
        } else if (e.eventName === "BudgetExhausted") {
          set({ budget: { tx } });
        } else if (e.eventName === "BackInRange") {
          set({ backInRange: { tx } });
        }
      }

      let end: LoopStatus | null = cur.budget ? "refused" : cur.backInRange && !cur.requested ? "absorbed" : null;
      for (const e of decodeVault(b.logs)) {
        if ((e.args as { positionId?: bigint } | undefined)?.positionId !== opts.positionId) continue;
        const tx = e.transactionHash!;
        if (e.eventName === "Rebalanced") {
          const [ms, receipt] = await Promise.all([baseBlockTimeMs(e.blockNumber!), base.getTransactionReceipt({ hash: tx })]);
          set({
            callback: { tx, ms, lower: e.args.tickLower, upper: e.args.tickUpper, fees0: e.args.fees0, fees1: e.args.fees1, gas: receipt.gasUsed },
          });
          end = "rebalanced";
        } else if (e.eventName === "RebalanceSkipped") {
          set({ skipped: { tx, reason: e.args.reason } });
          end = "skipped";
        } else if (e.eventName === "Parked") {
          set({ parked: { tx } });
          end = "parked";
        }
      }

      // Only now is this window fully handled; a failed read above replays it from the same blocks.
      handled.forEach((k) => opts.seen.add(k));
      baseFrom = b.head + ONE;
      lasnaFrom = l.head + ONE;

      // The Base callback can be visible before Lasna's request is (different RPCs): wait for both hops.
      if (end === "rebalanced" && !cur.requested) end = null;
      if (!end && cur.callback && cur.requested) end = "rebalanced";
      if (end) return set({ status: end });
    } catch {
      // A public RPC hiccup; try the same window again.
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  if (!opts.signal.aborted) set({ status: "timeout" });
}
