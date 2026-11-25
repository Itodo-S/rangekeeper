import type { Hash } from "viem";
import { addr, decodeReactive, reactive, waitForLog } from "./common.js";

/** Wait until the reactive contract on Lasna has picked up a newly armed position. */
export async function waitForWatch(positionId: bigint, fromBlock: bigint, timeoutMs = 90_000): Promise<Hash | undefined> {
  const hit = await waitForLog(
    reactive,
    { address: addr.reactive, fromBlock },
    (logs) => decodeReactive(logs).find((l) => l.eventName === "WatchAdded" && l.args.positionId === positionId),
    timeoutMs,
  );
  return hit?.transactionHash ?? undefined;
}

export interface ReactiveEvent {
  name: string;
  tx: Hash;
  block: bigint;
  args: Record<string, unknown>;
}

/**
 * Collect the reactive contract's decision events for one position (plus the contract-wide
 * CronStarted / CronStopped) over a time window. Stops early once `until` matches.
 */
export async function reactiveEventsFor(
  positionId: bigint,
  fromBlock: bigint,
  windowMs: number,
  until?: (e: ReactiveEvent) => boolean,
): Promise<ReactiveEvent[]> {
  const events: ReactiveEvent[] = [];
  await waitForLog(
    reactive,
    { address: addr.reactive, fromBlock },
    (logs) => {
      let done = false;
      for (const l of decodeReactive(logs)) {
        const args = (l.args ?? {}) as Record<string, unknown>;
        const mine = args.positionId === positionId;
        const cron = l.eventName === "CronStarted" || l.eventName === "CronStopped";
        if (!mine && !cron) continue;
        const e = { name: l.eventName ?? "?", tx: l.transactionHash!, block: l.blockNumber!, args };
        events.push(e);
        if (until?.(e)) done = true;
      }
      return done ? true : undefined;
    },
    windowMs,
  );
  return events;
}
