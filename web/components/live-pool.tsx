"use client";

import { useState } from "react";
import { useAccount } from "wagmi";

import { addr, explorer, fmtPrice, priceAt, short } from "@/lib/chain";
import { inRange, useLive, type Position } from "@/lib/live";
import { useNow } from "@/lib/use-now";
import { IconAlert, IconBox, IconCheck, IconClock } from "./icons";
import { RangeChart } from "./range-chart";
import { Card, Ext, fmtToken, Stat } from "./ui";

/** Fee value in rkUSD at today's price (rkETH fees converted). */
function feeValue(p: Position, price: number): number {
  const eth = Number(addr.ethIsToken0 ? p.fees0 : p.fees1) / 1e18;
  const usd = Number(addr.ethIsToken0 ? p.fees1 : p.fees0) / 1e18;
  return eth * price + usd;
}

export function StatusBadge({ state }: { state: "in" | "out" | "closed" }) {
  if (state === "closed") return <span className="inline-flex items-center gap-1.5 text-muted">closed</span>;
  return state === "in" ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-good-wash px-2 py-0.5 text-xs font-medium text-good-ink">
      <IconCheck size={12} strokeWidth={2.5} /> in range
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-wash px-2 py-0.5 text-xs font-medium text-ink">
      <IconAlert size={12} className="text-warning" /> out of range
    </span>
  );
}

function Skeleton() {
  return (
    <Card>
      <div className="grid grid-cols-2 gap-5 sm:grid-cols-4" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <div className="h-3 w-20 animate-pulse rounded bg-surface-2" />
            <div className="mt-2 h-6 w-28 animate-pulse rounded bg-surface-2" />
          </div>
        ))}
      </div>
      <div className="mt-8 h-24 animate-pulse rounded-xl bg-surface-2" aria-hidden />
      <p className="mt-4 text-sm text-muted">Reading Base Sepolia and Lasna…</p>
    </Card>
  );
}

export function LivePool() {
  const { data, isPending, error } = useLive();
  const { address } = useAccount();
  const [showClosed, setShowClosed] = useState(false);
  const now = useNow(5_000);

  if (isPending) return <Skeleton />;
  if (error || !data)
    return (
      <Card>
        <p className="text-sm text-ink-2">Couldn&apos;t reach the public RPCs just now. Retrying every few seconds.</p>
      </Card>
    );

  const price = priceAt(data.tick);
  const active = data.positions.filter((p) => p.active);
  const mine = address ? active.find((p) => p.owner.toLowerCase() === address.toLowerCase()) : undefined;
  const totalRanges = data.positions.reduce((s, p) => s + p.rebalances, 0);
  const totalFees = data.positions.reduce((s, p) => s + feeValue(p, price), 0);
  const listed = showClosed ? data.positions : active;

  return (
    <Card flush className="overflow-hidden">
      <div className="grid grid-cols-2 border-b border-hairline sm:grid-cols-4">
        {[
          <Stat key="p" label="Pool price" value={fmtPrice(price)} note={`rkUSD per rkETH · tick ${data.tick}`} />,
          <Stat key="a" label="Armed positions" value={active.length} note={`${data.watchIds.length} watched on Lasna`} />,
          <Stat key="r" label="Re-ranges so far" value={totalRanges} note={`across ${data.positions.length} positions`} />,
          <Stat
            key="f"
            label="Fees paid to owners"
            value={`${totalFees.toLocaleString("en-US", { maximumFractionDigits: 2 })} rkUSD`}
            note="test tokens, mostly from our own demo swaps"
          />,
        ].map((s, i) => (
          <div
            key={i}
            className={`px-5 py-5 sm:px-6 ${i % 2 === 1 ? "border-l border-hairline" : ""} ${i >= 2 ? "border-t border-hairline sm:border-t-0" : ""} ${i === 2 ? "sm:border-l" : ""}`}
          >
            {s}
          </div>
        ))}
      </div>

      <div className="px-5 pt-6 sm:px-6">
        <RangeChart tick={data.tick} positions={active} highlightId={mine?.id} />
      </div>

      <div className="flex flex-wrap items-center gap-2 px-5 pt-4 text-xs text-ink-2 sm:px-6">
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-ring px-2 py-1">
          <IconClock size={13} className={data.cronActive ? "text-accent" : "text-muted"} />
          Cron clock {data.cronActive ? "on, timing a dwell" : "off, nothing to time"}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-ring px-2 py-1 font-mono tnum">
          <IconBox size={13} className="text-muted" />
          Base {data.baseBlock.toString()}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-ring px-2 py-1 font-mono tnum">
          <IconBox size={13} className="text-muted" />
          Lasna {data.lasnaBlock.toString()}
        </span>
      </div>

      <div className="mt-6 border-t border-hairline">
        <div className="flex items-center justify-between gap-3 px-5 py-3 sm:px-6">
          <p className="text-sm font-medium text-ink">{showClosed ? "Every position the vault has managed" : "Positions the vault manages right now"}</p>
          <button
            className="cursor-pointer rounded-lg px-2 py-1 text-xs text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
            onClick={() => setShowClosed((v) => !v)}
            aria-pressed={showClosed}
          >
            {showClosed ? "Show armed only" : `Show closed too (${data.positions.length - active.length})`}
          </button>
        </div>
        {listed.length === 0 ? (
          <p className="px-5 pb-6 text-sm text-muted sm:px-6">None armed right now.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-y border-hairline bg-surface-2/50 text-xs text-muted">
                  <th className="py-2.5 pl-5 pr-3 font-medium sm:pl-6">Position</th>
                  <th className="py-2.5 pr-3 font-medium">Range (rkUSD)</th>
                  <th className="py-2.5 pr-3 font-medium">Status</th>
                  <th className="py-2.5 pr-3 text-right font-medium">Re-ranges</th>
                  <th className="py-2.5 pr-3 text-right font-medium">Fees paid</th>
                  <th className="py-2.5 pr-3 font-medium">Owner</th>
                  <th className="py-2.5 pr-5 font-medium sm:pr-6">Expires</th>
                </tr>
              </thead>
              <tbody className="tnum">
                {listed.map((p) => (
                  <tr key={p.id.toString()} className="border-b border-hairline transition-colors last:border-0 hover:bg-surface-2/40">
                    <td className="py-3 pl-5 pr-3 font-medium text-ink sm:pl-6">
                      #{p.id.toString()}
                      {mine?.id === p.id && (
                        <span className="ml-2 rounded-full bg-accent-wash px-1.5 py-0.5 text-[11px] font-medium text-accent-ink">yours</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-ink-2">
                      {fmtPrice(priceAt(p.tickLower))} – {fmtPrice(priceAt(p.tickUpper))}
                    </td>
                    <td className="py-3 pr-3">
                      <StatusBadge state={!p.active ? "closed" : inRange(p, data.tick) ? "in" : "out"} />
                    </td>
                    <td className="py-3 pr-3 text-right text-ink-2">
                      {p.rebalances}
                      <span className="text-muted">
                        {" "}
                        · {p.countToday}/{p.maxPerDay} today
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-right text-ink-2">
                      {fmtToken(addr.ethIsToken0 ? p.fees0 : p.fees1, 4)} rkETH + {fmtToken(addr.ethIsToken0 ? p.fees1 : p.fees0, 2)} rkUSD
                    </td>
                    <td className="py-3 pr-3 font-mono text-[13px]">
                      <Ext href={explorer.baseAddr(p.owner)}>{short(p.owner)}</Ext>
                    </td>
                    <td className="py-3 pr-5 text-ink-2 sm:pr-6">
                      {!p.active ? "–" : p.expiresAt === 0 ? "never" : now === null ? "…" : p.expiresAt <= now ? "expired, sweepable" : `in ${Math.ceil((p.expiresAt - now) / 60)} min`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}
