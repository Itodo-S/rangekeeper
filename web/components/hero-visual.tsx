/**
 * The product in one picture: the price wanders inside a range, leaves it, and Rangekeeper mints a new
 * range around it. A schematic, not live data (the live pool is the next section). Plays once on load;
 * with reduced motion it renders the end state.
 */
export function HeroVisual({ median }: { median: string | null }) {
  const price =
    "M20 190 C 40 190, 45 176, 60 176 S 85 196, 100 196 S 125 172, 140 172 S 165 190, 180 190 S 205 168, 220 168 S 245 184, 255 184 S 272 166, 282 162 S 296 128, 310 108 S 335 92, 350 92 S 375 104, 390 104 S 415 86, 430 86 S 455 100, 470 100 S 495 90, 510 90 S 530 96, 540 96";
  // One string: React renders a <title> with several children as empty on the server.
  const label = `The price moves inside a range, leaves it, and a new range is opened around the new price${median ? `, ${median} later in the median live loop` : ""}.`;
  return (
    <figure className="card relative m-0 overflow-hidden rounded-2xl">
      <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-3 sm:px-5">
        <p className="text-sm font-medium text-ink">
          rkETH / rkUSD <span className="ml-1.5 font-normal text-muted">one position, over time</span>
        </p>
        <span className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-muted">schematic</span>
      </div>
      <svg viewBox="0 0 560 300" className="block h-auto w-full" role="img" aria-labelledby="hero-visual-title">
        <title id="hero-visual-title">{label}</title>
        {[50, 100, 150, 200, 250].map((y) => (
          <line key={y} x1="20" x2="540" y1={y} y2={y} stroke="var(--hairline)" strokeWidth="1" />
        ))}

        {/* the range the position started in */}
        <rect className="hero-old" x="20" y="150" width="280" height="64" rx="8" fill="var(--good-wash)" stroke="var(--good)" strokeWidth="1.5" />
        {/* the range Rangekeeper opens */}
        <rect className="hero-new" x="300" y="62" width="240" height="64" rx="8" fill="var(--good-wash)" stroke="var(--good)" strokeWidth="1.5" />

        <path className="hero-price" d={price} pathLength={1} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" />

        <g className="hero-late" style={{ animationDelay: "2.05s" }}>
          <circle cx="291" cy="150" r="5" fill="var(--warning)" stroke="var(--surface)" strokeWidth="2" />
          <text x="280" y="138" textAnchor="end" fontSize="13" fill="var(--ink-2)">
            leaves its range
          </text>
        </g>
        <g className="hero-late" style={{ animationDelay: "2.7s" }}>
          <text x="306" y="50" fontSize="13" fontWeight="600" fill="var(--ink)">
            re-centred{median ? ` · ${median} median` : ""}
          </text>
          <text x="532" y="146" textAnchor="end" fontSize="12" fill="var(--muted)">
            new range, earning again
          </text>
          <text x="28" y="234" fontSize="12" fill="var(--muted)">
            old range, closed
          </text>
        </g>
        <text x="540" y="286" textAnchor="end" fontSize="11" fill="var(--muted)" fontFamily="var(--font-mono)">
          time →
        </text>
      </svg>
      <figcaption className="flex flex-wrap gap-x-5 gap-y-1.5 border-t border-hairline px-4 py-3 text-xs text-ink-2 sm:px-5">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm border border-good bg-good-wash" /> range the position earns in
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded bg-accent" /> pool price
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-warning" /> out of range
        </span>
      </figcaption>
    </figure>
  );
}
