"use client";

import { useEffect, useRef, useState } from "react";

import { fmtPrice, priceAt } from "@/lib/chain";
import { inRange, type Position } from "@/lib/live";
import { IconAlert, IconCheck } from "./icons";

const ROW = 30;
const BAND = 12;
const TOP = 34; // room for the current-price label
const AXIS = 30;
const LEFT = 44; // room for "#12"
const RIGHT = 16;

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** ~5 round price ticks across [lo, hi]. */
function niceTicks(lo: number, hi: number, count = 5): number[] {
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
  return out;
}

export function RangeChart({
  tick,
  positions,
  highlightId,
}: {
  tick: number;
  positions: Position[];
  highlightId?: bigint;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [focus, setFocus] = useState<bigint | null>(null);

  const rows = [...positions].sort((a, b) => Number(a.id - b.id));
  const price = priceAt(tick);
  const lows = rows.map((p) => priceAt(p.tickLower));
  const highs = rows.map((p) => priceAt(p.tickUpper));
  let lo = Math.min(price * 0.97, ...lows);
  let hi = Math.max(price * 1.03, ...highs);
  const pad = (hi - lo) * 0.08;
  lo -= pad;
  hi += pad;

  const plotW = Math.max(0, width - LEFT - RIGHT);
  const x = (p: number) => LEFT + ((p - lo) / (hi - lo)) * plotW;
  const height = TOP + Math.max(rows.length, 1) * ROW + AXIS;
  const px = x(price);
  const priceLabel = `${fmtPrice(price)} rkUSD`;
  // Keep the price label inside the plot.
  const labelAnchor = px > LEFT + plotW - 70 ? "end" : px < LEFT + 70 ? "start" : "middle";

  const focused = rows.find((p) => p.id === focus);

  return (
    <figure className="m-0">
      <div ref={ref} className="w-full">
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`Current price ${priceLabel}. ${rows.length} armed position${rows.length === 1 ? "" : "s"}; ${rows.filter((p) => inRange(p, tick)).length} in range.`}
          >
            {/* axis */}
            <line x1={LEFT} x2={LEFT + plotW} y1={height - AXIS + 4} y2={height - AXIS + 4} stroke="var(--axis)" strokeWidth={1} />
            {niceTicks(lo, hi).map((v) => (
              <g key={v}>
                <line x1={x(v)} x2={x(v)} y1={TOP - 6} y2={height - AXIS + 4} stroke="var(--hairline)" strokeWidth={1} />
                <text x={x(v)} y={height - AXIS + 20} textAnchor="middle" fontSize={11} fill="var(--muted)" className="tnum">
                  {v.toLocaleString("en-US")}
                </text>
              </g>
            ))}

            {/* nothing armed: show where a demo position (±120 ticks) would sit */}
            {rows.length === 0 && (
              <g>
                <rect
                  x={x(priceAt(tick - 120))}
                  y={TOP + (ROW - BAND) / 2 - 2}
                  width={Math.max(x(priceAt(tick + 120)) - x(priceAt(tick - 120)), 4)}
                  height={BAND + 4}
                  rx={5}
                  fill="var(--good-wash)"
                  stroke="var(--good)"
                  strokeOpacity={0.7}
                  strokeDasharray="4 4"
                />
                {x(priceAt(tick + 120)) + 190 < LEFT + plotW && (
                  <text x={x(priceAt(tick + 120)) + 8} y={TOP + ROW / 2 + 4} fontSize={11} fill="var(--muted)">
                    a demo position would sit here
                  </text>
                )}
              </g>
            )}

            {/* ranges */}
            {rows.map((p, i) => {
              const y = TOP + i * ROW + (ROW - BAND) / 2;
              const x0 = x(priceAt(p.tickLower));
              const x1 = x(priceAt(p.tickUpper));
              const ok = inRange(p, tick);
              const mine = highlightId === p.id;
              return (
                <g
                  key={p.id.toString()}
                  tabIndex={0}
                  onMouseEnter={() => setFocus(p.id)}
                  onMouseLeave={() => setFocus(null)}
                  onFocus={() => setFocus(p.id)}
                  onBlur={() => setFocus(null)}
                  className="cursor-default outline-none"
                >
                  {/* generous hit target */}
                  <rect x={LEFT} y={TOP + i * ROW} width={plotW} height={ROW} fill="transparent" />
                  <text x={LEFT - 8} y={y + BAND - 1} textAnchor="end" fontSize={11} fill={mine ? "var(--ink)" : "var(--muted)"} fontWeight={mine ? 600 : 400}>
                    #{p.id.toString()}
                  </text>
                  {mine && <rect x={x0 - 3} y={y - 3} width={Math.max(x1 - x0, 4) + 6} height={BAND + 6} rx={6} fill="none" stroke="var(--ink)" strokeWidth={1.5} />}
                  <rect
                    x={x0}
                    y={y}
                    width={Math.max(x1 - x0, 4)}
                    height={BAND}
                    rx={4}
                    fill={ok ? "var(--good)" : "var(--warning)"}
                    opacity={focus === null || focus === p.id ? 1 : 0.45}
                  />
                </g>
              );
            })}

            {/* current price */}
            <line x1={px} x2={px} y1={TOP - 8} y2={height - AXIS + 4} stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" />
            <circle cx={px} cy={TOP - 8} r={4} fill="var(--accent)" stroke="var(--surface)" strokeWidth={2} />
            <text x={px + (labelAnchor === "start" ? 8 : labelAnchor === "end" ? -8 : 0)} y={TOP - 16} textAnchor={labelAnchor} fontSize={12} fontWeight={600} fill="var(--ink)" className="tnum">
              {priceLabel}
            </text>
          </svg>
        )}
      </div>

      <figcaption className="mt-2 flex min-h-6 flex-wrap items-center gap-x-5 gap-y-1 text-xs text-ink-2">
        {focused ? (
          <span className="tnum">
            <strong className="font-semibold text-ink">#{focused.id.toString()}</strong> · {fmtPrice(priceAt(focused.tickLower))} – {fmtPrice(priceAt(focused.tickUpper))} rkUSD ·{" "}
            {inRange(focused, tick) ? "in range, earning fees" : "out of range"} · re-ranged {focused.rebalances}× · waits{" "}
            {focused.minDwell} s before acting
          </span>
        ) : rows.length === 0 ? (
          <span>No positions armed right now. Open one in “Try it” below and its range appears here, live.</span>
        ) : (
          <>
            <Legend swatch={<span className="inline-block h-2.5 w-4 rounded-sm bg-good" />} icon={<IconCheck size={12} strokeWidth={2.5} />} label="In range, earning fees" />
            <Legend swatch={<span className="inline-block h-2.5 w-4 rounded-sm bg-warning" />} icon={<IconAlert size={12} />} label="Out of range, Rangekeeper is on it" />
            <Legend swatch={<span className="inline-block h-3 w-0.5 rounded bg-accent" />} label="Current price" />
          </>
        )}
      </figcaption>
    </figure>
  );
}

function Legend({ swatch, icon, label }: { swatch: React.ReactNode; icon?: React.ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {swatch}
      {icon && <span aria-hidden className="text-ink">{icon}</span>}
      {label}
    </span>
  );
}
