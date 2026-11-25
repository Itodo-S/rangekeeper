import type { ReactNode } from "react";
import { formatUnits } from "viem";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-ring bg-surface p-5 sm:p-6 ${className}`}>{children}</div>;
}

export function SectionTitle({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: ReactNode }) {
  return (
    <header className="mb-5 max-w-2xl">
      {eyebrow && <p className="mb-1 text-xs font-medium uppercase tracking-wider text-muted">{eyebrow}</p>}
      <h2 className="text-2xl font-semibold tracking-tight text-ink">{title}</h2>
      {children && <div className="mt-2 text-[15px] leading-relaxed text-ink-2">{children}</div>}
    </header>
  );
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-ink-2">{label}</p>
      <p className="mt-0.5 truncate text-xl font-semibold text-ink">{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    </div>
  );
}

export function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="ext" href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

export function fmtToken(v: bigint, digits = 4, decimals = 18): string {
  const n = Number(formatUnits(v, decimals));
  if (n === 0) return "0";
  if (n < 10 ** -digits) return `<${(10 ** -digits).toFixed(digits)}`;
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function Pill({ tone, children }: { tone: "good" | "warning" | "muted" | "accent"; children: ReactNode }) {
  const dot = { good: "bg-good", warning: "bg-warning", muted: "bg-muted", accent: "bg-accent" }[tone];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-ring px-2 py-0.5 text-xs text-ink-2">
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {children}
    </span>
  );
}
