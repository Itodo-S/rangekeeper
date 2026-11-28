"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Hash } from "viem";
import { useAccount, useBalance, useConnect, useDisconnect, useSwitchChain, useWriteContract } from "wagmi";

import {
  addr,
  base,
  baseBlockTimeMs,
  baseSepolia,
  decodeReactive,
  decodeTryout,
  explorer,
  fmtPrice,
  getLogsSince,
  priceAt,
  rangekeeperTryoutAbi,
  rangekeeperVaultAbi,
  reactive,
  short,
} from "@/lib/chain";
import { useLive } from "@/lib/live";
import { trackLoop, type Loop, type LoopStatus } from "@/lib/track";
import { Card, Ext, fmtToken } from "./ui";

const NUDGE_TICKS = 300; // ~3%: well past a ±120-tick demo range

interface Mine {
  owner: string;
  positionId: bigint;
  lower: number;
  upper: number;
  dwell: number;
  openTx?: Hash;
  watchTx?: Hash;
}

const errText = (e: unknown) => {
  const m = (e as { shortMessage?: string; message?: string })?.shortMessage ?? (e as Error)?.message ?? String(e);
  if (/provider not found/i.test(m)) return "No browser wallet found. Install one such as MetaMask or Rabby, then reload.";
  return /reject|denied|cancel/i.test(m) ? "Cancelled in the wallet." : m.split("\n")[0];
};

const noSubscription = () => () => {};

export function TryIt() {
  const { address, chainId, isConnected } = useAccount();
  const { connectors, connect, isPending: connecting, variables: connectVars, error: connectError } = useConnect();
  const connectingUid = connecting && connectVars && "uid" in connectVars.connector ? connectVars.connector.uid : null;
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: switching } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();
  const { data: bal } = useBalance({ address, chainId: baseSepolia.id, query: { refetchInterval: 10_000 } });
  const { data: live } = useLive();
  const qc = useQueryClient();

  const [dwell, setDwell] = useState(0);
  const [opened, setOpened] = useState<Mine | null>(null);
  const [closedIds, setClosedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState<null | "open" | "nudge" | "close">(null);
  const [msg, setMsg] = useState<React.ReactNode>(null);
  const [loops, setLoops] = useState<Loop[]>([]);
  const tracker = useRef<AbortController | null>(null);
  const seenLasna = useRef(new Set<string>());
  useEffect(() => () => tracker.current?.abort(), []);

  // Your position: the one opened on this page, or one this wallet already had armed (after a reload).
  // Its range comes from the chain, so it follows every re-range.
  const me = address?.toLowerCase();
  const armed = live?.positions.filter((p) => p.active && p.owner.toLowerCase() === me && !closedIds.includes(p.id.toString())) ?? [];
  const onChain = live?.positions.find((p) => p.id === opened?.positionId);
  const session = opened && opened.owner === me && onChain?.active !== false && !closedIds.includes(opened.positionId.toString()) ? opened : null;
  const livePosition = session ? onChain : armed[0];
  const mine: Mine | null = session
    ? { ...session, lower: onChain?.tickLower ?? session.lower, upper: onChain?.tickUpper ?? session.upper }
    : livePosition && me
      ? { owner: me, positionId: livePosition.id, lower: livePosition.tickLower, upper: livePosition.tickUpper, dwell: livePosition.minDwell }
      : null;

  // Wallets that announce themselves (EIP-6963) are listed by name, so someone with several installed
  // can choose. Otherwise fall back to whichever wallet owns window.ethereum.
  // Only after hydration: the server cannot know which wallets are installed.
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  const announced = hydrated ? connectors.filter((c) => c.id !== "injected") : [];
  const wallets = announced.length ? announced : connectors.filter((c) => c.id === "injected");
  const wrongChain = isConnected && chainId !== baseSepolia.id;
  const noGas = bal !== undefined && bal.value === 0n;

  async function open() {
    if (!me) return;
    setBusy("open");
    setMsg(null);
    try {
      const lasnaFrom = await reactive.getBlockNumber();
      const tx = await writeContractAsync({
        address: addr.tryout,
        abi: rangekeeperTryoutAbi,
        functionName: "openDemoPosition",
        args: [dwell],
        chainId: baseSepolia.id,
      });
      const r = await base.waitForTransactionReceipt({ hash: tx });
      if (r.status !== "success") throw new Error("The open transaction reverted.");
      const ev = decodeTryout(r.logs).find((l) => l.eventName === "DemoOpened");
      if (!ev || ev.eventName !== "DemoOpened") throw new Error("No DemoOpened event in the receipt.");
      const m: Mine = { owner: me, positionId: ev.args.positionId, lower: ev.args.lower, upper: ev.args.upper, dwell, openTx: tx };
      setOpened(m);
      setLoops([]);
      qc.invalidateQueries({ queryKey: ["live"] });
      setBusy(null);
      // Wait for the reactive contract to start watching it.
      for (let i = 0; i < 60; i++) {
        const { logs } = await getLogsSince("lasna", addr.reactive, lasnaFrom);
        const w = decodeReactive(logs).find((l) => l.eventName === "WatchAdded" && l.args.positionId === m.positionId);
        if (w) {
          setOpened((cur) => (cur && cur.positionId === m.positionId ? { ...cur, watchTx: w.transactionHash } : cur));
          return;
        }
        await new Promise((res) => setTimeout(res, 2_000));
      }
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(null);
    }
  }

  async function nudge(up: boolean) {
    if (!mine) return;
    setBusy("nudge");
    setMsg(null);
    try {
      const lasnaFrom = await reactive.getBlockNumber();
      const tx = await writeContractAsync({
        address: addr.tryout,
        abi: rangekeeperTryoutAbi,
        functionName: "nudge",
        args: [up, NUDGE_TICKS],
        chainId: baseSepolia.id,
      });
      const r = await base.waitForTransactionReceipt({ hash: tx });
      if (r.status !== "success") throw new Error("The nudge reverted.");
      const ev = decodeTryout(r.logs).find((l) => l.eventName === "Nudged");
      const fromTick = ev && ev.eventName === "Nudged" ? ev.args.fromTick : 0;
      const toTick = ev && ev.eventName === "Nudged" ? ev.args.toTick : 0;
      const ms = await baseBlockTimeMs(r.blockNumber);
      const loop: Loop = { swap: { tx, ms, fromTick, toTick }, status: "tracking" };
      // A newer swap takes over from the loop before it.
      tracker.current?.abort();
      const ctl = (tracker.current = new AbortController());
      setLoops((ls) =>
        [loop, ...ls.map((l) => (l.status === "tracking" ? { ...l, status: "superseded" as const } : l))].slice(0, 6),
      );
      qc.invalidateQueries({ queryKey: ["live"] });
      void trackLoop(
        loop,
        { positionId: mine.positionId, baseFrom: r.blockNumber, lasnaFrom, dwell: mine.dwell, seen: seenLasna.current, signal: ctl.signal },
        (next) => {
          setLoops((ls) => ls.map((l) => (l.swap.tx === next.swap.tx ? next : l)));
          if (next.status !== "tracking") qc.invalidateQueries({ queryKey: ["live"] });
        },
      );
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(null);
    }
  }

  async function close() {
    if (!mine) return;
    setBusy("close");
    setMsg(null);
    try {
      const tx = await writeContractAsync({
        address: addr.vault,
        abi: rangekeeperVaultAbi,
        functionName: "disarm",
        args: [mine.positionId],
        chainId: baseSepolia.id,
      });
      await base.waitForTransactionReceipt({ hash: tx });
      tracker.current?.abort();
      setClosedIds((ids) => [...ids, mine.positionId.toString()]);
      setOpened(null);
      setLoops([]);
      setMsg(
        <>
          Closed. The position NFT and any idle tokens are back in your wallet (tx <Ext href={explorer.baseTx(tx)}>{short(tx)}</Ext>).
        </>,
      );
      qc.invalidateQueries({ queryKey: ["live"] });
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(null);
    }
  }

  const tick = live?.tick;
  const mineInRange = mine && tick !== undefined ? tick >= mine.lower && tick < mine.upper : undefined;

  return (
    <Card className="space-y-6">
      {/* Step 0: wallet */}
      <Step n={1} title="Connect a wallet on Base Sepolia" done={isConnected && !wrongChain}>
        {!isConnected ? (
          <div className="flex flex-wrap items-center gap-3">
            {wallets.map((c, i) => (
              <Button
                key={c.uid}
                variant={i === 0 ? "primary" : "secondary"}
                onClick={() => connect({ connector: c, chainId: baseSepolia.id })}
                disabled={connecting}
              >
                {connectingUid === c.uid
                  ? `Confirm in ${announced.length ? c.name : "your wallet"}…`
                  : announced.length
                    ? c.name
                    : "Connect wallet"}
              </Button>
            ))}
            <span className="text-xs text-muted">
              Any browser wallet works. You only pay testnet gas: about 0.000001 Base Sepolia ETH per transaction in our runs.
            </span>
            {connectError && <p className="w-full text-xs text-critical">{errText(connectError)}</p>}
          </div>
        ) : wrongChain ? (
          <Button onClick={() => switchChain({ chainId: baseSepolia.id })} disabled={switching}>
            {switching ? "Switching…" : "Switch to Base Sepolia"}
          </Button>
        ) : (
          <p className="text-sm text-ink-2">
            <span className="tnum">{address && short(address)}</span> · {bal ? `${fmtToken(bal.value, 5)} ETH` : "…"}{" "}
            <button className="ml-2 cursor-pointer text-xs text-muted underline" onClick={() => disconnect()}>
              disconnect
            </button>
            {noGas && (
              <span className="mt-1 block text-xs">
                You need a little Base Sepolia ETH for gas:{" "}
                <Ext href="https://portal.cdp.coinbase.com/products/faucet">Coinbase faucet</Ext> ·{" "}
                <Ext href="https://www.alchemy.com/faucets/base-sepolia">Alchemy faucet</Ext>
              </span>
            )}
          </p>
        )}
      </Step>

      {/* Step 1: open */}
      <Step n={2} title="Open a demo position and hand it to Rangekeeper" done={!!mine}>
        {mine ? (
          <div className="space-y-1 text-sm text-ink-2">
            <p>
              Position <strong className="text-ink">#{mine.positionId.toString()}</strong> covers{" "}
              <span className="tnum">
                {fmtPrice(priceAt(mine.lower))} – {fmtPrice(priceAt(mine.upper))}
              </span>{" "}
              rkUSD and is {mineInRange === undefined ? "…" : mineInRange ? "in range, earning fees" : "out of range"}. It waits{" "}
              {mine.dwell} s before acting. Fees go to your wallet.
            </p>
            <p className="text-xs text-muted">
              {mine.openTx && (
                <>
                  Opened <Ext href={explorer.baseTx(mine.openTx)}>{short(mine.openTx)}</Ext> ·{" "}
                </>
              )}
              {mine.watchTx ? (
                <>
                  Lasna started watching <Ext href={explorer.lasnaTx(mine.watchTx)}>{short(mine.watchTx)}</Ext>
                </>
              ) : mine.openTx ? (
                "waiting for Lasna to start watching…"
              ) : (
                "already armed from an earlier visit"
              )}
              {livePosition && ` · re-ranged ${livePosition.rebalances}× (${livePosition.countToday}/${livePosition.maxPerDay} today)`}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <fieldset className="flex flex-wrap gap-2" disabled={!isConnected || wrongChain}>
              <legend className="mb-2 text-xs text-muted">How long must the price stay out before Rangekeeper acts?</legend>
              {[
                { v: 0, label: "Act at once", hint: "fastest loop" },
                { v: 30, label: "Wait 30 s", hint: "ignores wicks" },
              ].map((o) => (
                <label
                  key={o.v}
                  className={`cursor-pointer rounded-xl border px-3 py-2 text-sm ${dwell === o.v ? "border-accent bg-accent-wash text-ink" : "border-ring text-ink-2"}`}
                >
                  <input type="radio" name="dwell" className="sr-only" checked={dwell === o.v} onChange={() => setDwell(o.v)} />
                  {o.label} <span className="text-xs text-muted">· {o.hint}</span>
                </label>
              ))}
            </fieldset>
            <Button onClick={open} disabled={!isConnected || wrongChain || busy !== null}>
              {busy === "open" ? "Opening… confirm in your wallet" : "Open demo position"}
            </Button>
            <p className="text-xs text-muted">
              One transaction mints test tokens, opens a ±1.2% Uniswap v3 position in the demo pool and arms it in the vault, with you as owner. Demo
              positions expire after an hour; the next visitor&apos;s transaction then closes yours and returns the NFT to you.
            </p>
          </div>
        )}
      </Step>

      {/* Step 2: nudge */}
      <Step n={3} title="Push the price out of range, then watch" done={loops.some((l) => l.status === "rebalanced")}>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => nudge(true)} disabled={!mine || busy !== null || wrongChain}>
            {busy === "nudge" ? "Swapping…" : "Price up 3%"}
          </Button>
          <Button variant="secondary" onClick={() => nudge(false)} disabled={!mine || busy !== null || wrongChain}>
            Price down 3%
          </Button>
          {mine && (
            <button className="ml-auto cursor-pointer text-xs text-muted underline disabled:opacity-50" onClick={close} disabled={busy !== null}>
              {busy === "close" ? "Closing…" : "Close position, return the NFT"}
            </button>
          )}
        </div>
        <p className="mt-2 text-xs text-muted">
          A single swap in the demo pool. You sign nothing after this: Lasna sees the swap, decides, and calls the vault back on Base.
          {mine?.dwell ? " With a 30 s dwell, try a wick: push it out, then straight back, and watch Rangekeeper stand down." : ""}
        </p>

        {loops.length > 0 && (
          <ol className="mt-5 space-y-4">
            {loops.map((l, i) => (
              <LoopCard key={l.swap.tx} loop={l} latest={i === 0} dwell={mine?.dwell ?? 0} />
            ))}
          </ol>
        )}
      </Step>

      {msg && <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-ink-2">{msg}</p>}
    </Card>
  );
}

function LoopCard({ loop: l, latest, dwell }: { loop: Loop; latest: boolean; dwell: number }) {
  const loopMs = l.callback ? l.callback.ms - l.swap.ms : undefined;
  const headline: Record<LoopStatus, string> = {
    tracking: "Following the loop…",
    rebalanced: `Re-centred ${loopMs !== undefined ? `${(loopMs / 1000).toFixed(1)} s after your swap` : ""}`,
    absorbed: "Wick absorbed: back in range before the dwell ran out, so no callback was requested and the position was left alone",
    refused: "Refused: this position has used its daily re-range budget",
    skipped: "The vault re-checked the price, found it back in range and skipped",
    parked: "The vault withdrew but could not re-mint, so it parked the funds for you to collect",
    superseded: "Overtaken by your next swap",
    timeout: "No answer within 4 minutes. Check the Lasna feed below",
  };
  return (
    <li className={`rounded-xl border border-ring p-4 ${latest ? "" : "opacity-60"}`}>
      <p className="mb-3 text-sm font-medium text-ink">
        {l.status === "tracking" && <span className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-accent align-middle" />}
        {headline[l.status]}
      </p>
      <ol className="grid gap-3 sm:grid-cols-3">
        <Hop
          chain="Base Sepolia"
          title="1 · Swap"
          tx={l.swap.tx}
          href={explorer.baseTx(l.swap.tx)}
          lines={[`price ${fmtPrice(priceAt(l.swap.fromTick))} → ${fmtPrice(priceAt(l.swap.toTick))}`]}
        />
        <Hop
          chain="Reactive Lasna"
          title="2 · Decide"
          tx={l.budget?.tx ?? l.requested?.tx ?? l.backInRange?.tx ?? l.outOfRange?.tx}
          href={(h) => explorer.lasnaTx(h)}
          waiting={
            l.status === "tracking" && !l.requested
              ? l.outOfRange
                ? `saw it leave; waiting out the ${dwell} s dwell on Cron ticks`
                : "waiting for the reactive contract…"
              : undefined
          }
          lines={
            l.budget
              ? ["BudgetExhausted: no callback requested"]
              : l.requested
                ? [
                    `requested re-range (${l.requested.requestsToday} today)`,
                    l.outOfRange && l.outOfRange.tx !== l.requested.tx
                      ? `by a Cron tick, ${Math.round((l.requested.ms - l.outOfRange.ms) / 1000)} s after leaving range`
                      : "in the swap's own reaction, no waiting",
                  ]
                : l.backInRange
                  ? ["OutOfRange, then BackInRange: stood down"]
                  : []
          }
        />
        <Hop
          chain="Base Sepolia"
          title="3 · Re-centre"
          tx={l.callback?.tx ?? l.skipped?.tx ?? l.parked?.tx}
          href={(h) => explorer.baseTx(h)}
          waiting={l.status === "tracking" && l.requested ? "callback on its way…" : undefined}
          lines={
            l.callback
              ? [
                  `new range ${fmtPrice(priceAt(l.callback.lower))} – ${fmtPrice(priceAt(l.callback.upper))}`,
                  `fees to you: ${fmtToken(addr.ethIsToken0 ? l.callback.fees0 : l.callback.fees1, 5)} rkETH + ${fmtToken(addr.ethIsToken0 ? l.callback.fees1 : l.callback.fees0, 3)} rkUSD`,
                  l.callback.gas ? `gas ${Number(l.callback.gas).toLocaleString("en-US")}` : "",
                ].filter(Boolean)
              : l.skipped
                ? ["RebalanceSkipped: price already back in range"]
                : l.status !== "tracking"
                  ? ["not needed"]
                  : []
          }
        />
      </ol>
    </li>
  );
}

function Hop({
  chain,
  title,
  tx,
  href,
  lines,
  waiting,
}: {
  chain: string;
  title: string;
  tx?: Hash;
  href: string | ((h: Hash) => string);
  lines: string[];
  waiting?: string;
}) {
  const link = tx ? (typeof href === "string" ? href : href(tx)) : undefined;
  return (
    <li className="min-w-0 rounded-lg bg-surface-2 p-3">
      <p className="text-xs text-muted">{chain}</p>
      <p className="text-sm font-medium text-ink">{title}</p>
      {link && tx && (
        <p className="mt-1 text-xs">
          <Ext href={link}>{short(tx)}</Ext>
        </p>
      )}
      {lines.map((t) => (
        <p key={t} className="mt-1 text-xs text-ink-2 tnum">
          {t}
        </p>
      ))}
      {waiting && <p className="mt-1 text-xs text-muted">{waiting}</p>}
    </li>
  );
}

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children: React.ReactNode }) {
  return (
    <section className="grid grid-cols-[28px_1fr] gap-x-3">
      <span
        className={`mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${done ? "bg-good text-white" : "border border-ring text-ink-2"}`}
        aria-hidden
      >
        {done ? "✓" : n}
      </span>
      <div className="min-w-0">
        <h3 className="mb-2 mt-1 text-[15px] font-semibold text-ink">{title}</h3>
        {children}
      </div>
    </section>
  );
}

function Button({
  children,
  onClick,
  disabled,
  variant = "primary",
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  variant?: "primary" | "secondary";
}) {
  const cls =
    variant === "primary"
      ? "bg-ink text-page hover:opacity-90"
      : "border border-ring bg-surface text-ink hover:bg-surface-2";
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`cursor-pointer rounded-xl px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${cls}`}
    >
      {children}
    </button>
  );
}
