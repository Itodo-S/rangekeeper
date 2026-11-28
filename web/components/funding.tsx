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
  const cells = [
    <Stat key="r" label="Reactive contract" value={bal === null ? "…" : `${bal.toFixed(3)} lREACT`} note="pays for watching and deciding" />,
    <Stat key="l" label="Loops left, about" value={left === null ? "…" : left} note={lreactPerLoop ? `at ${lreactPerLoop.toFixed(3)} lREACT per loop, as measured` : undefined} />,
    <Stat key="v" label="Vault" value={data ? `${Number(formatEther(data.vaultBalance)).toFixed(5)} ETH` : "…"} note="pays for callbacks on Base" />,
    <Stat
      key="d"
      label="Debt"
      value={debt === null ? "…" : debt === BigInt(0) ? "None" : formatEther(debt)}
      note="any debt would stop deliveries"
    />,
  ];
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4">
      {cells.map((c, i) => (
        <div
          key={i}
          className={`px-5 py-5 sm:px-6 ${i % 2 === 1 ? "border-l border-hairline" : ""} ${i >= 2 ? "border-t border-hairline lg:border-t-0" : ""} ${i === 2 ? "lg:border-l" : ""}`}
        >
          {c}
        </div>
      ))}
    </div>
  );
}
