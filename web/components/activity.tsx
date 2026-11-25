"use client";

import { useQuery } from "@tanstack/react-query";

import { addr, decodeReactive, explorer, fmtPrice, lasnaBlockTimeMs, priceAt, reactive, short } from "@/lib/chain";
import { ago, useNow } from "@/lib/use-now";
import { Card, Ext } from "./ui";

const SHOWN = 24;
const LOOKBACK = BigInt(29_000); // Lasna serves at most 30,000 blocks per eth_getLogs (about 9 hours)

interface Item {
  key: string;
  block: bigint;
  tx: string;
  name: string;
  text: string;
  at: number;
}

const blockTimes = new Map<bigint, number>();
async function timeOf(block: bigint) {
  const hit = blockTimes.get(block);
  if (hit !== undefined) return hit;
  const s = Math.floor((await lasnaBlockTimeMs(block)) / 1000);
  blockTimes.set(block, s);
  return s;
}

function describe(name: string, a: Record<string, unknown>): string | null {
  const id = a.positionId !== undefined ? `#${String(a.positionId)}` : "";
  switch (name) {
    case "WatchAdded":
      return `${id} armed: now watching its pool`;
    case "WatchRemoved":
      return `${id} closed: stopped watching it`;
    case "OutOfRange":
      return `${id} left its range at ${fmtPrice(priceAt(Number(a.tick)))} rkUSD`;
    case "BackInRange":
      return `${id} came back in range before its dwell ran out: stood down`;
    case "RebalanceRequested":
      return `${id}: asked Base to re-centre it (${String(a.requestsToday)} today)`;
    case "RangeUpdated":
      return `${id} re-centred to ${fmtPrice(priceAt(Number(a.lower)))} – ${fmtPrice(priceAt(Number(a.upper)))} rkUSD`;
    case "RequestCleared":
      return `${id}: the vault declined the request (reason ${String(a.reason)})`;
    case "RequestExpired":
      return `${id}: no answer to a request in 5 minutes, may ask again`;
    case "BudgetExhausted":
      return `${id}: daily budget used up, refused to act`;
    case "CronStarted":
      return "Clock on: subscribed to Cron to time a dwell";
    case "CronStopped":
      return "Clock off: unsubscribed from Cron";
    case "PoolSubscribed":
      return "Subscribed to the pool's swaps";
    case "PoolUnsubscribed":
      return "Nothing left to watch: unsubscribed from the pool";
    default:
      return null;
  }
}

async function fetchActivity(): Promise<Item[]> {
  const head = await reactive.getBlockNumber();
  const from = head > LOOKBACK + addr.lasnaDeployBlock ? head - LOOKBACK : addr.lasnaDeployBlock;
  const logs = decodeReactive(await reactive.getLogs({ address: addr.reactive, fromBlock: from, toBlock: head }));
  const rows: Omit<Item, "at">[] = [];
  for (const l of logs) {
    const text = describe(l.eventName, (l.args ?? {}) as Record<string, unknown>);
    if (text) rows.push({ key: `${l.transactionHash}:${l.logIndex}`, block: l.blockNumber!, tx: l.transactionHash!, name: l.eventName, text });
  }
  const shown = rows.reverse().slice(0, SHOWN);
  return Promise.all(shown.map(async (r) => ({ ...r, at: await timeOf(r.block) })));
}

export function Activity() {
  const { data, isPending, error } = useQuery({ queryKey: ["activity"], queryFn: fetchActivity, refetchInterval: 6_000 });
  const now = useNow(5_000);

  return (
    <Card>
      {isPending ? (
        <p className="text-sm text-muted">Reading the reactive contract&apos;s log on Lasna…</p>
      ) : error && !data ? (
        <p className="text-sm text-ink-2">Couldn&apos;t reach Lasna just now. Retrying every few seconds.</p>
      ) : data && data.length === 0 ? (
        <p className="text-sm text-ink-2">
          Quiet for the last 9 hours, and that is the point: with nothing armed the contract holds no pool or Cron subscription, so it costs nothing.
        </p>
      ) : (
        <ul className="divide-y divide-hairline">
          {data?.map((i) => (
            <li key={i.key} className="grid grid-cols-[84px_1fr_auto] items-baseline gap-3 py-2 text-sm">
              <span className="text-xs text-muted tnum">{now === null ? "" : ago(now - i.at)}</span>
              <span className="min-w-0 text-ink-2">{i.text}</span>
              <span className="text-xs">
                <Ext href={explorer.lasnaTx(i.tx)}>{short(i.tx)}</Ext>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
