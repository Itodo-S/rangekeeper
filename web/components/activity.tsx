"use client";

import { useQuery } from "@tanstack/react-query";

import { addr, decodeReactive, explorer, fmtPrice, lasnaBlockTimeMs, priceAt, reactive, short } from "@/lib/chain";
import { ago, useNow } from "@/lib/use-now";
import { IconMinus } from "./icons";
import { Card, TxChip } from "./ui";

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

const TONE: Record<string, string> = {
  RangeUpdated: "bg-good",
  WatchAdded: "bg-good",
  OutOfRange: "bg-warning",
  BudgetExhausted: "bg-warning",
  RequestExpired: "bg-warning",
  RequestCleared: "bg-warning",
  RebalanceRequested: "bg-accent",
  CronStarted: "bg-accent",
};

export function Activity() {
  const { data, isPending, error } = useQuery({ queryKey: ["activity"], queryFn: fetchActivity, refetchInterval: 6_000 });
  const now = useNow(5_000);

  return (
    <Card flush className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-5 py-3 sm:px-6">
        <p className="font-mono text-xs text-ink-2">
          RangekeeperReactive <span className="text-muted">· Lasna</span>
        </p>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted">
          <span className={`h-1.5 w-1.5 rounded-full ${data ? "pulse-dot bg-good text-good" : "bg-muted"}`} />
          reads its log every 6 s
        </span>
      </div>
      {isPending ? (
        <div className="space-y-3 px-5 py-5 sm:px-6" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-4 animate-pulse rounded bg-surface-2" style={{ width: `${85 - i * 15}%` }} />
          ))}
          <p className="pt-1 text-sm text-muted">Reading the reactive contract&apos;s log on Lasna…</p>
        </div>
      ) : error && !data ? (
        <p className="px-5 py-5 text-sm text-ink-2 sm:px-6">Couldn&apos;t reach Lasna just now. Retrying every few seconds.</p>
      ) : data && data.length === 0 ? (
        <div className="flex items-start gap-3 px-5 py-6 sm:px-6">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-muted">
            <IconMinus size={16} />
          </span>
          <div>
            <p className="text-sm font-medium text-ink">Quiet for the last 9 hours, and that is the point.</p>
            <p className="mt-1 text-sm text-ink-2">
              With nothing armed, the contract holds no pool or Cron subscription, so it costs nothing. Open a position below and its decisions
              appear here.
            </p>
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-hairline">
          {data?.map((i, n) => (
            <li
              key={i.key}
              className={`grid grid-cols-[72px_1fr] items-baseline gap-x-3 gap-y-1 px-5 py-2.5 text-sm sm:grid-cols-[84px_170px_1fr_auto] sm:px-6 ${n === 0 ? "fade-up" : ""}`}
            >
              <span className="font-mono text-xs text-muted tnum">{now === null ? "" : ago(now - i.at)}</span>
              <span className="hidden items-center gap-2 font-mono text-xs text-ink-2 sm:inline-flex">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${TONE[i.name] ?? "bg-muted"}`} />
                {i.name}
              </span>
              <span className="min-w-0 text-ink-2">{i.text}</span>
              <span className="col-start-2 text-xs sm:col-start-auto">
                <TxChip href={explorer.lasnaTx(i.tx)}>{short(i.tx)}</TxChip>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
