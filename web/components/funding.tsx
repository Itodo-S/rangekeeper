"use client";

import { formatEther } from "viem";

import { useLive } from "@/lib/live";
import { Stat } from "./ui";

/** How much running budget is left, and whether either side owes the network anything (debt stops delivery). */
export function Funding({ lreactPerLoop }: { lreactPerLoop: number | null }) {
  const { data } = useLive();
  const bal = data ? Number(formatEther(data.reactiveBalance)) : null;
  const left = bal !== null && lreactPerLoop ? Math.floor(bal / lreactPerLoop) : null;
  const debt = data ? data.reactiveDebt + data.vaultDebt : null;
  return (
    <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
      <Stat label="Reactive contract" value={bal === null ? "…" : `${bal.toFixed(3)} lREACT`} note="pays for watching and deciding" />
      <Stat label="Loops left, about" value={left === null ? "…" : left} note={lreactPerLoop ? `at ${lreactPerLoop.toFixed(3)} lREACT per loop, as measured` : undefined} />
      <Stat label="Vault" value={data ? `${Number(formatEther(data.vaultBalance)).toFixed(5)} ETH` : "…"} note="pays for callbacks on Base" />
      <Stat label="Debt" value={debt === null ? "…" : debt === BigInt(0) ? "none" : `${formatEther(debt)}`} note="any debt stops deliveries" />
    </div>
  );
}
