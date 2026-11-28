import type { ReactNode } from "react";
import { formatUnits } from "viem";

import { IconExternal, Spinner } from "./icons";

/** `flush` drops the padding, for cards whose content runs edge to edge (strips, tables, split panels). */
export function Card({ children, className = "", flush }: { children: ReactNode; className?: string; flush?: boolean }) {
  return <div className={`card rounded-2xl ${flush ? "" : "p-5 sm:p-6"} ${className}`}>{children}</div>;
}

/** A page section with a small numbered eyebrow, a title and an optional lead. */
export function Section({
  id,
  eyebrow,
  title,
  lead,
  aside,
  children,
  className = "",
}: {
  id?: string;
  eyebrow?: string;
  title: string;
  lead?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={`scroll-mt-20 py-12 sm:py-16 ${className}`}>
      <header className="mb-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="max-w-2xl">
          {eyebrow && <p className="mb-3 font-mono text-xs uppercase tracking-[0.14em] text-muted">{eyebrow}</p>}
          <h2 className="text-[28px] font-semibold leading-tight tracking-tight text-ink sm:text-[34px]">{title}</h2>
          {lead && <div className="mt-3 text-base leading-relaxed text-ink-2 sm:text-[17px]">{lead}</div>}
        </div>
        {aside}
      </header>
      {children}
    </section>
  );
}

export function Stat({ label, value, note, size = "md" }: { label: string; value: ReactNode; note?: ReactNode; size?: "md" | "lg" }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={`mt-1 truncate font-semibold tracking-tight text-ink tnum ${size === "lg" ? "text-3xl sm:text-4xl" : "text-xl sm:text-2xl"}`}>
        {value}
      </p>
      {note && <p className="mt-1 text-xs leading-snug text-muted">{note}</p>}
    </div>
  );
}

export function Ext({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a className={`ext ${className}`} href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

/** A transaction or event as a compact monospace chip that opens the explorer. */
export function TxChip({ href, children, title }: { href: string; children: ReactNode; title?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={title}
      className="inline-flex items-center gap-1 rounded-md border border-ring bg-surface-2 px-1.5 py-0.5 font-mono text-[12px] text-ink-2 transition-colors hover:border-ring-strong hover:text-ink"
    >
      {children}
      <IconExternal size={11} className="opacity-60" />
    </a>
  );
}

export function fmtToken(v: bigint, digits = 4, decimals = 18): string {
  const n = Number(formatUnits(v, decimals));
  if (n === 0) return "0";
  if (n < 10 ** -digits) return `<${(10 ** -digits).toFixed(digits)}`;
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function Pill({ tone, children, pulse }: { tone: "good" | "warning" | "muted" | "accent"; children: ReactNode; pulse?: boolean }) {
  const dot = { good: "bg-good text-good", warning: "bg-warning text-warning", muted: "bg-muted text-muted", accent: "bg-accent text-accent" }[tone];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-ring bg-surface px-2.5 py-1 text-xs text-ink-2">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot} ${pulse ? "pulse-dot" : ""}`} />
      {children}
    </span>
  );
}

const btnBase =
  "inline-flex h-10 cursor-pointer select-none items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium transition-[background-color,border-color,color,opacity,transform] duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100";
const btnVariant = {
  primary: "bg-ink text-page hover:bg-ink/85",
  secondary: "border border-ring-strong bg-surface text-ink hover:bg-surface-2",
  ghost: "text-ink-2 hover:bg-surface-2 hover:text-ink",
};

export function Button({
  children,
  onClick,
  disabled,
  loading,
  variant = "primary",
  className = "",
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: keyof typeof btnVariant;
  className?: string;
}) {
  return (
    <button onClick={onClick} disabled={disabled || loading} aria-busy={loading || undefined} className={`${btnBase} ${btnVariant[variant]} ${className}`}>
      {loading && <Spinner size={14} />}
      {children}
    </button>
  );
}

export function ButtonLink({
  href,
  children,
  variant = "primary",
  external,
  className = "",
}: {
  href: string;
  children: ReactNode;
  variant?: keyof typeof btnVariant;
  external?: boolean;
  className?: string;
}) {
  return (
    <a href={href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})} className={`${btnBase} ${btnVariant[variant]} ${className}`}>
      {children}
    </a>
  );
}
