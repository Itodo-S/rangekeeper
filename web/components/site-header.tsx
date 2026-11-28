"use client";

import { useLive } from "@/lib/live";
import { IconCode, Logo } from "./icons";

export const REPO = "https://github.com/Itodo-S/rangekeeper";

const NAV = [
  { href: "#live", label: "Live pool" },
  { href: "#try", label: "Try it" },
  { href: "#proof", label: "Proof" },
  { href: "#how", label: "How it works" },
  { href: "#contracts", label: "Contracts" },
];

/** Sticky header. The status light is real: green once both chains answer, grey while they don't. */
export function SiteHeader() {
  const { data, error } = useLive();
  const up = !!data && !error;
  return (
    <header className="sticky top-0 z-30 border-b border-hairline bg-page/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-8">
        <a href="#top" className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-ink">
          <Logo />
          Rangekeeper
        </a>
        <nav aria-label="Sections" className="hidden items-center gap-1 text-sm text-ink-2 md:flex">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className="rounded-lg px-2.5 py-1.5 transition-colors hover:bg-surface-2 hover:text-ink">
              {n.label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span
            className="hidden items-center gap-2 rounded-full border border-ring px-2.5 py-1 text-xs text-ink-2 sm:inline-flex"
            title={up ? "Both chains are answering" : "Waiting for the public RPCs"}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${up ? "pulse-dot bg-good text-good" : "bg-muted"}`} />
            {up ? "Live on testnet" : "Connecting…"}
          </span>
          <a
            href={REPO}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-ring px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-ring-strong hover:text-ink"
          >
            <IconCode size={14} />
            Source
          </a>
          <a href="#try" className="inline-flex h-8 items-center rounded-lg bg-ink px-3 text-xs font-medium text-page transition-opacity hover:opacity-85 md:hidden">
            Try it
          </a>
        </div>
      </div>
    </header>
  );
}
