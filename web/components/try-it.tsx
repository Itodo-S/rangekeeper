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
import { IconAlert, IconArrowDown, IconArrowUp, IconCheck, IconInfo, IconMinus, IconWallet, Spinner } from "./icons";
import { Button, Card, Ext, fmtToken, TxChip } from "./ui";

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
  const walletDone = isConnected && !wrongChain;
  const looped = loops.some((l) => l.status === "rebalanced");
  const current = !walletDone ? 1 : !mine ? 2 : 3;

  return (
    <Card flush className="overflow-hidden">
      <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* the three steps */}
        <ol className="p-5 sm:p-7">
          <Step n={1} title="Connect a wallet on Base Sepolia" done={walletDone} current={current === 1}>
            {!isConnected ? (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {wallets.map((c, i) => (
                    <Button
                      key={c.uid}
                      variant={i === 0 ? "primary" : "secondary"}
                      onClick={() => connect({ connector: c, chainId: baseSepolia.id })}
                      disabled={connecting}
                      loading={connectingUid === c.uid}
                    >
                      {connectingUid === c.uid ? (
                        `Confirm in ${announced.length ? c.name : "your wallet"}…`
                      ) : (
                        <>
                          {i === 0 && <IconWallet size={15} />}
                          {announced.length ? c.name : "Connect wallet"}
                        </>
                      )}
                    </Button>
                  ))}
                </div>
                <p className="text-xs leading-relaxed text-muted">
                  Any browser wallet works. You only pay testnet gas: about 0.000001 Base Sepolia ETH per transaction in our runs.
                </p>
                {connectError && <p className="text-xs text-critical">{errText(connectError)}</p>}
              </div>
            ) : wrongChain ? (
              <Button onClick={() => switchChain({ chainId: baseSepolia.id })} loading={switching}>
                {switching ? "Switching…" : "Switch to Base Sepolia"}
              </Button>
            ) : (
              <div className="text-sm text-ink-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-2 rounded-lg border border-ring bg-surface-2 px-2.5 py-1.5 font-mono text-[13px] text-ink tnum">
                    <span className="h-1.5 w-1.5 rounded-full bg-good" />
                    {address && short(address)}
                  </span>
                  <span className="tnum text-ink-2">{bal ? `${fmtToken(bal.value, 5)} ETH` : "…"}</span>
                  <button className="cursor-pointer rounded-md px-1.5 py-1 text-xs text-muted transition-colors hover:bg-surface-2 hover:text-ink" onClick={() => disconnect()}>
                    Disconnect
                  </button>
                </div>
                {noGas && (
                  <p className="mt-2 text-xs">
                    You need a little Base Sepolia ETH for gas:{" "}
                    <Ext href="https://portal.cdp.coinbase.com/products/faucet">Coinbase faucet</Ext> ·{" "}
                    <Ext href="https://www.alchemy.com/faucets/base-sepolia">Alchemy faucet</Ext>
                  </p>
                )}
              </div>
            )}
          </Step>

          <Step n={2} title="Open a demo position and hand it to Rangekeeper" done={!!mine} current={current === 2}>
            {mine ? (
              <div className="space-y-2 text-sm text-ink-2">
                <p>
                  Position <strong className="font-semibold text-ink">#{mine.positionId.toString()}</strong> covers{" "}
                  <span className="font-medium text-ink tnum">
                    {fmtPrice(priceAt(mine.lower))} – {fmtPrice(priceAt(mine.upper))}
                  </span>{" "}
                  rkUSD and is {mineInRange === undefined ? "…" : mineInRange ? "in range, earning fees" : "out of range"}. It waits {mine.dwell} s
                  before acting. Fees go to your wallet.
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted">
                  {mine.openTx && (
                    <span className="inline-flex items-center gap-1.5">
                      Opened <TxChip href={explorer.baseTx(mine.openTx)}>{short(mine.openTx)}</TxChip>
                    </span>
                  )}
                  {mine.watchTx ? (
                    <span className="inline-flex items-center gap-1.5">
                      Lasna watching <TxChip href={explorer.lasnaTx(mine.watchTx)}>{short(mine.watchTx)}</TxChip>
                    </span>
                  ) : mine.openTx ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Spinner size={12} /> waiting for Lasna to start watching
                    </span>
                  ) : (
                    <span>already armed from an earlier visit</span>
                  )}
                  {livePosition && (
                    <span>
                      · re-ranged {livePosition.rebalances}× ({livePosition.countToday}/{livePosition.maxPerDay} today)
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <fieldset className="grid grid-cols-2 gap-2" disabled={!isConnected || wrongChain}>
                  <legend className="mb-2 text-xs text-muted">How long must the price stay out before Rangekeeper acts?</legend>
                  {[
                    { v: 0, label: "Act at once", hint: "fastest loop" },
                    { v: 30, label: "Wait 30 s", hint: "ignores wicks" },
                  ].map((o) => (
                    <label
                      key={o.v}
                      className={`relative cursor-pointer rounded-xl border px-3 py-2.5 transition-colors has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${dwell === o.v ? "border-accent bg-accent-wash" : "border-ring hover:border-ring-strong"}`}
                    >
                      <input type="radio" name="dwell" className="sr-only" checked={dwell === o.v} onChange={() => setDwell(o.v)} />
                      <span className="block text-sm font-medium text-ink">{o.label}</span>
                      <span className="block text-xs text-muted">{o.hint}</span>
                      {dwell === o.v && (
                        <span className="absolute right-2.5 top-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-white">
                          <IconCheck size={10} strokeWidth={3} />
                        </span>
                      )}
                    </label>
                  ))}
                </fieldset>
                <Button onClick={open} disabled={!isConnected || wrongChain || busy !== null} loading={busy === "open"}>
                  {busy === "open" ? "Opening… confirm in your wallet" : "Open demo position"}
                </Button>
                <p className="text-xs leading-relaxed text-muted">
                  One transaction mints test tokens, opens a ±1.2% Uniswap v3 position in the demo pool and arms it in the vault, with you as owner.
                  Demo positions expire after an hour; the next visitor&apos;s transaction then closes yours and returns the NFT to you.
                </p>
              </div>
            )}
          </Step>

          <Step n={3} title="Push the price out of range, then watch" done={looped} current={current === 3} last>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => nudge(true)} disabled={!mine || busy !== null || wrongChain} loading={busy === "nudge"}>
                {busy === "nudge" ? "Swapping…" : (
                  <>
                    <IconArrowUp size={15} /> Price up 3%
                  </>
                )}
              </Button>
              <Button variant="secondary" onClick={() => nudge(false)} disabled={!mine || busy !== null || wrongChain}>
                <IconArrowDown size={15} /> Price down 3%
              </Button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">
              A single swap in the demo pool. You sign nothing after this: Lasna sees the swap, decides, and calls the vault back on Base.
              {mine?.dwell ? " With a 30 s dwell, try a wick: push it out, then straight back, and watch Rangekeeper stand down." : ""}
            </p>
            {mine && (
              <Button variant="ghost" onClick={close} disabled={busy !== null} loading={busy === "close"} className="-ml-2 mt-2 h-8 px-2 text-xs">
                {busy === "close" ? "Closing…" : "Close position and return the NFT"}
              </Button>
            )}
          </Step>

          {msg && (
            <div role="status" className="mt-2 flex gap-2.5 rounded-xl border border-ring bg-surface-2 px-3 py-2.5 text-sm text-ink-2">
              <IconInfo size={16} className="mt-0.5 shrink-0 text-muted" />
              <div className="min-w-0">{msg}</div>
            </div>
          )}
        </ol>

        {/* the loop, hop by hop */}
        <div className="border-t border-hairline bg-surface-2/40 p-5 sm:p-7 lg:border-l lg:border-t-0">
          <div className="mb-5 flex items-baseline justify-between gap-3">
            <h3 className="text-[15px] font-semibold text-ink">The loop, as it happens</h3>
            <span className="font-mono text-[11px] uppercase tracking-wider text-muted">Base → Lasna → Base</span>
          </div>
          {loops.length === 0 ? (
            <IdleLoop ready={!!mine} />
          ) : (
            <ol className="space-y-4" aria-live="polite">
              {loops.map((l, i) => (
                <LoopCard key={l.swap.tx} loop={l} latest={i === 0} dwell={mine?.dwell ?? 0} />
              ))}
            </ol>
          )}
        </div>
      </div>
    </Card>
  );
}

type HopState = "done" | "active" | "idle" | "skipped" | "refused";

function IdleLoop({ ready }: { ready: boolean }) {
  return (
    <div>
      <ol className="rounded-xl border border-dashed border-ring-strong p-4">
        <HopRow state="idle" chain="Base Sepolia" title="Swap" lines={["Your nudge moves the pool's price. Rangekeeper adds nothing to it."]} />
        <HopRow state="idle" chain="Reactive Lasna" title="Decide" lines={["react() sees the new tick, compares it with your range, and asks for a callback."]} />
        <HopRow state="idle" chain="Base Sepolia" title="Re-centre" lines={["The vault re-checks the price, collects your fees, and mints a fresh range."]} last />
      </ol>
      <p className="mt-4 text-sm text-ink-2">
        {ready ? "Your position is armed. Push the price in step 3 and each hop lands here with its transaction." : "Open a position, push the price, and each hop lands here with its transaction."}
      </p>
    </div>
  );
}

function LoopCard({ loop: l, latest, dwell }: { loop: Loop; latest: boolean; dwell: number }) {
  const loopMs = l.callback ? l.callback.ms - l.swap.ms : undefined;
  const headline: Record<LoopStatus, string> = {
    tracking: "Following the loop…",
    rebalanced: "Re-centred, with no further signature from you",
    absorbed: "Wick absorbed: back in range before the dwell ran out, so no callback was requested and the position was left alone",
    refused: "Refused: this position has used its daily re-range budget",
    skipped: "The vault re-checked the price, found it back in range and skipped",
    parked: "The vault withdrew but could not re-mint, so it parked the funds for you to collect",
    superseded: "Overtaken by your next swap",
    timeout: "No answer within 4 minutes. Check the Lasna feed below",
  };
  const decideTx = l.budget?.tx ?? l.requested?.tx ?? l.backInRange?.tx ?? l.outOfRange?.tx;
  const recentreTx = l.callback?.tx ?? l.skipped?.tx ?? l.parked?.tx;
  const decide: HopState = l.budget ? "refused" : l.requested || l.backInRange ? "done" : l.status === "tracking" ? "active" : "skipped";
  const recentre: HopState = recentreTx ? (l.callback ? "done" : "skipped") : l.status === "tracking" ? (l.requested ? "active" : "idle") : "skipped";
  const tone =
    l.status === "rebalanced" ? "text-good-ink" : l.status === "tracking" ? "text-accent" : l.status === "refused" || l.status === "timeout" ? "text-ink" : "text-muted";

  return (
    <li className={`fade-up card rounded-xl p-4 transition-opacity ${latest ? "" : "opacity-55"}`}>
      <div className="mb-4 flex items-start gap-3">
        <span className={`mt-0.5 shrink-0 ${tone}`}>
          {l.status === "tracking" ? <Spinner size={16} /> : l.status === "rebalanced" ? <IconCheck size={16} strokeWidth={2.5} /> : l.status === "refused" || l.status === "timeout" ? <IconAlert size={16} className="text-warning" /> : <IconMinus size={16} />}
        </span>
        <p className="min-w-0 flex-1 text-sm font-medium text-ink">{headline[l.status]}</p>
        {loopMs !== undefined && (
          <span className="shrink-0 text-right">
            <span className="block font-mono text-2xl font-semibold leading-none tracking-tight text-ink tnum">{(loopMs / 1000).toFixed(1)} s</span>
            <span className="text-[11px] text-muted">swap to re-centred</span>
          </span>
        )}
      </div>
      <ol>
        <HopRow
          state="done"
          chain="Base Sepolia"
          title="Swap"
          tx={l.swap.tx}
          href={explorer.baseTx(l.swap.tx)}
          lines={[`price ${fmtPrice(priceAt(l.swap.fromTick))} → ${fmtPrice(priceAt(l.swap.toTick))}`]}
        />
        <HopRow
          state={decide}
          chain="Reactive Lasna"
          title="Decide"
          tx={decideTx}
          href={decideTx && explorer.lasnaTx(decideTx)}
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
        <HopRow
          state={recentre}
          chain="Base Sepolia"
          title="Re-centre"
          tx={recentreTx}
          href={recentreTx && explorer.baseTx(recentreTx)}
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
          last
        />
      </ol>
    </li>
  );
}

function HopRow({
  state,
  chain,
  title,
  tx,
  href,
  lines,
  waiting,
  last,
}: {
  state: HopState;
  chain: string;
  title: string;
  tx?: Hash;
  href?: string;
  lines: string[];
  waiting?: string;
  last?: boolean;
}) {
  const icon = {
    done: (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-good-wash text-good-ink">
        <IconCheck size={13} strokeWidth={2.75} />
      </span>
    ),
    active: (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent-wash text-accent">
        <Spinner size={14} />
      </span>
    ),
    idle: <span className="flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-ring-strong" />,
    skipped: (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-surface-2 text-muted">
        <IconMinus size={13} />
      </span>
    ),
    refused: (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-warning-wash text-ink">
        <IconAlert size={13} className="text-warning" />
      </span>
    ),
  }[state];
  return (
    <li className="relative grid grid-cols-[24px_1fr] gap-x-3">
      {!last && <span aria-hidden className="absolute bottom-0 left-[11.5px] top-7 w-px bg-hairline" />}
      <span className="relative">{icon}</span>
      <div className={`min-w-0 ${last ? "" : "pb-4"}`}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className={`text-sm font-medium ${state === "idle" ? "text-ink-2" : "text-ink"}`}>{title}</p>
          <span className="rounded bg-surface-2 px-1.5 py-px font-mono text-[10.5px] uppercase tracking-wide text-muted">{chain}</span>
          {tx && href && (
            <span className="ml-auto">
              <TxChip href={href}>{short(tx)}</TxChip>
            </span>
          )}
        </div>
        {lines.map((t) => (
          <p key={t} className="mt-1 text-xs leading-relaxed text-ink-2 tnum">
            {t}
          </p>
        ))}
        {waiting && <p className="mt-1 text-xs text-muted">{waiting}</p>}
      </div>
    </li>
  );
}

function Step({
  n,
  title,
  done,
  current,
  last,
  children,
}: {
  n: number;
  title: string;
  done?: boolean;
  current?: boolean;
  last?: boolean;
  children: React.ReactNode;
}) {
  return (
    <li className="relative grid grid-cols-[28px_1fr] gap-x-4">
      {!last && <span aria-hidden className={`absolute bottom-0 left-[13.5px] top-9 w-px ${done ? "bg-good/50" : "bg-hairline"}`} />}
      <span
        className={`relative mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold transition-colors ${
          done ? "bg-good text-white" : current ? "bg-ink text-page" : "border border-ring-strong text-muted"
        }`}
        aria-hidden
      >
        {done ? <IconCheck size={14} strokeWidth={3} /> : n}
      </span>
      <div className={`min-w-0 ${last ? "pb-2" : "pb-8"}`}>
        <h3 className={`mb-3 mt-1 text-[15px] font-semibold ${done || current ? "text-ink" : "text-ink-2"}`}>
          <span className="sr-only">Step {n}{done ? ", done" : ""}: </span>
          {title}
        </h3>
        {children}
      </div>
    </li>
  );
}
