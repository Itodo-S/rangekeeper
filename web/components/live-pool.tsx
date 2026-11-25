"use client";

import { useState } from "react";
import { useAccount } from "wagmi";

import { addr, explorer, fmtPrice, priceAt, short } from "@/lib/chain";
import { inRange, useLive, type Position } from "@/lib/live";
import { useNow } from "@/lib/use-now";
import { RangeChart } from "./range-chart";
import { Card, Ext, fmtToken, Pill, Stat } from "./ui";

/** Fee value in rkUSD at today's price (rkETH fees converted). */
function feeValue(p: Position, price: number): number {
  const eth = Number(addr.ethIsToken0 ? p.fees0 : p.fees1) / 1e18;
  const usd = Number(addr.ethIsToken0 ? p.fees1 : p.fees0) / 1e18;
  return eth * price + usd;
}

export function LivePool() {
  const { data, isPending, error } = useLive();
  const { address } = useAccount();
  const [showClosed, setShowClosed] = useState(false);
  const now = useNow(5_000);

  if (isPending)
    return (
      <Card>
        <p className="text-sm text-muted">Reading Base Sepolia and Lasna…</p>
      </Card>
    );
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
    <Card>
      <div className="mb-6 grid grid-cols-2 gap-5 sm:grid-cols-4">
        <Stat label="Pool price" value={<span>{fmtPrice(price)}</span>} note={`rkUSD per rkETH · tick ${data.tick}`} />
        <Stat label="Armed positions" value={active.length} note={`${data.watchIds.length} watched on Lasna`} />
        <Stat label="Re-ranges so far" value={totalRanges} note={`across ${data.positions.length} positions`} />
        <Stat label="Fees paid to owners" value={`${totalFees.toLocaleString("en-US", { maximumFractionDigits: 2 })} rkUSD`} note="test tokens, mostly from our own demo swaps" />
      </div>

      <RangeChart tick={data.tick} positions={active} highlightId={mine?.id} />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Pill tone={data.cronActive ? "accent" : "muted"}>
          Cron clock {data.cronActive ? "on: timing a dwell" : "off: nothing to time"}
        </Pill>
        <Pill tone="muted">Base block {data.baseBlock.toString()}</Pill>
        <Pill tone="muted">Lasna block {data.lasnaBlock.toString()}</Pill>
      </div>

      <div className="mt-6 overflow-x-auto">
        <table className={`w-full text-left text-sm ${listed.length ? "min-w-[640px]" : ""}`}>
          <caption className="mb-2 text-left text-xs text-muted">
            {showClosed ? "Every position the vault has managed" : "Positions the vault manages right now"} ·{" "}
            <button className="ext cursor-pointer underline" onClick={() => setShowClosed((v) => !v)}>
              {showClosed ? "show armed only" : "show closed too"}
            </button>
          </caption>
          <thead className={`text-xs text-muted ${listed.length === 0 ? "sr-only" : ""}`}>
            <tr className="border-b border-hairline">
              <th className="py-2 pr-3 font-medium">Position</th>
              <th className="py-2 pr-3 font-medium">Range (rkUSD)</th>
              <th className="py-2 pr-3 font-medium">Status</th>
              <th className="py-2 pr-3 text-right font-medium">Re-ranges</th>
              <th className="py-2 pr-3 text-right font-medium">Fees paid</th>
              <th className="py-2 pr-3 font-medium">Owner</th>
              <th className="py-2 font-medium">Expires</th>
            </tr>
          </thead>
          <tbody className="tnum">
            {listed.length === 0 && (
              <tr>
                <td colSpan={7} className="py-1 text-muted">
                  None armed.
                </td>
              </tr>
            )}
            {listed.map((p) => (
              <tr key={p.id.toString()} className="border-b border-hairline last:border-0">
                <td className="py-2 pr-3 font-medium text-ink">
                  #{p.id.toString()}
                  {mine?.id === p.id && <span className="ml-1.5 text-xs font-normal text-accent-ink">yours</span>}
                </td>
                <td className="py-2 pr-3 text-ink-2">
                  {fmtPrice(priceAt(p.tickLower))} – {fmtPrice(priceAt(p.tickUpper))}
                </td>
                <td className="py-2 pr-3">
                  {!p.active ? (
                    <span className="text-muted">closed</span>
                  ) : inRange(p, data.tick) ? (
                    <span className="text-ink-2">
                      <span className="font-semibold text-good-ink">✓</span> in range
                    </span>
                  ) : (
                    <span className="text-ink-2">
                      <span className="font-semibold text-ink">!</span> out of range
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3 text-right text-ink-2">
                  {p.rebalances}
                  <span className="text-muted"> · {p.countToday}/{p.maxPerDay} today</span>
                </td>
                <td className="py-2 pr-3 text-right text-ink-2">
                  {fmtToken(addr.ethIsToken0 ? p.fees0 : p.fees1, 4)} rkETH + {fmtToken(addr.ethIsToken0 ? p.fees1 : p.fees0, 2)} rkUSD
                </td>
                <td className="py-2 pr-3">
                  <Ext href={explorer.baseAddr(p.owner)}>{short(p.owner)}</Ext>
                </td>
                <td className="py-2 text-ink-2">
                  {!p.active ? "–" : p.expiresAt === 0 ? "never" : now === null ? "…" : p.expiresAt <= now ? "expired, sweepable" : `in ${Math.ceil((p.expiresAt - now) / 60)} min`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
