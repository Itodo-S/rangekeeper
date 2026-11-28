import { Activity } from "@/components/activity";
import { CopyButton } from "@/components/copy-button";
import { Funding } from "@/components/funding";
import { HeroVisual } from "@/components/hero-visual";
import { IconAlert, IconArrowRight, IconCode, IconExternal, IconShield, Logo } from "@/components/icons";
import { LivePool } from "@/components/live-pool";
import { REPO, SiteHeader } from "@/components/site-header";
import { TryIt } from "@/components/try-it";
import { ButtonLink, Card, Section, Stat, TxChip } from "@/components/ui";
import { addr, explorer, short } from "@/lib/chain";
import { loops, proofs } from "@/lib/results";

// A no-break space keeps "1.8 s" on one line.
const s1 = (ms: number | null | undefined) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)}\u00a0s`);

export default function Page() {
  const sum = loops?.summary ?? null;
  const perLoop = sum && sum.rebalanced ? Number(sum.costs.lreactSpentByReactive) / sum.rebalanced : null;
  const budgetProofs = loops?.budgetRefusals.filter((b) => b.budgetExhaustedTx && !b.requested) ?? [];

  return (
    <>
      <SiteHeader />
      <main id="top">
        {/* hero */}
        <div className="relative overflow-hidden">
          <div aria-hidden className="grid-bg pointer-events-none absolute inset-0" />
          <div aria-hidden className="glow pointer-events-none absolute inset-0" />
          <div className="relative mx-auto max-w-6xl px-4 sm:px-8">
            <section className="grid items-center gap-12 pb-12 pt-14 sm:pt-20 lg:grid-cols-[1.05fr_1fr] lg:gap-14 lg:pb-16 lg:pt-24">
              <div>
                <p className="inline-flex items-center gap-2 rounded-full border border-ring bg-surface/70 px-3 py-1 text-xs text-ink-2 backdrop-blur">
                  <span className="h-1.5 w-1.5 rounded-full bg-good" />
                  Running now on Base Sepolia and Reactive Lasna
                </p>
                <h1 className="mt-6 text-[40px] font-semibold leading-[1.04] tracking-[-0.03em] text-ink sm:text-[56px] lg:text-[58px]">
                  A Uniswap position <span className="lg:block">that keeps itself</span> <span className="lg:block">in range.</span>
                </h1>
                <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-ink-2 sm:text-lg">
                  I follow DeFi closely but never became an LP, because a concentrated position stops earning the moment the price walks out of it, and
                  I won&apos;t sit watching a chart. Rangekeeper does the watching on Reactive Network. It re-centres the position on Base and sends the
                  fees to my wallet. No bot, no server, nothing of mine running.
                </p>
                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <ButtonLink href="#try" className="h-11 px-5">
                    Try it live <IconArrowRight size={16} />
                  </ButtonLink>
                  <ButtonLink href="#proof" variant="secondary" className="h-11 px-5">
                    See the proof
                  </ButtonLink>
                  <ButtonLink href={REPO} variant="ghost" external className="h-11 px-3">
                    <IconCode size={16} /> Read the code
                  </ButtonLink>
                </div>
                <p className="mt-5 text-xs text-muted">Three wallet clicks · free test tokens · no sign-up</p>
              </div>
              <HeroVisual median={sum ? s1(sum.loopMedianMs) : null} />
            </section>

            {sum && (
              <dl className="card mb-6 grid grid-cols-2 overflow-hidden rounded-2xl lg:grid-cols-4">
                {[
                  { k: "Swap to re-centred, median", v: sum.loopMedianMs == null ? "–" : (sum.loopMedianMs / 1000).toFixed(1), u: "s", n: `all between ${s1(sum.loopMinMs)} and ${s1(sum.loopMaxMs)}` },
                  { k: "Live loops re-centred", v: `${sum.rebalanced} / ${sum.loops}`, n: "every hash is listed under Proof" },
                  { k: "Cost per loop", v: perLoop ? perLoop.toFixed(3) : "–", u: "lREACT", n: "everything the run spent, over its loops" },
                  { k: "Keepers or servers to run", v: "0", n: "Reactive Network does the watching" },
                ].map((m, i) => (
                  <div
                    key={m.k}
                    className={`px-5 py-5 sm:px-6 sm:py-6 ${i % 2 === 1 ? "border-l border-hairline" : ""} ${i >= 2 ? "border-t border-hairline lg:border-t-0" : ""} ${i === 2 ? "lg:border-l" : ""}`}
                  >
                    <dt className="text-xs font-medium text-muted">{m.k}</dt>
                    <dd className="mt-1.5 text-[26px] font-semibold leading-none tracking-tight text-ink tnum sm:text-[30px]">
                      {m.v}
                      {m.u && <span className="ml-1 text-base font-medium tracking-normal text-ink-2 sm:text-lg">{m.u}</span>}
                    </dd>
                    <dd className="mt-2 text-xs text-muted">{m.n}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </div>

        <div className="mx-auto max-w-6xl px-4 sm:px-8">
          <Section
            id="live"
            eyebrow="01 · Live pool"
            title="Live on Base Sepolia"
            lead="Each band is a position the vault is looking after. The line is the pool's price right now. Everything here is read from the chains in your browser."
          >
            <LivePool />
          </Section>

          <Section
            id="try"
            className="border-t border-hairline"
            eyebrow="02 · Try it"
            title="Three wallet clicks, then hands off"
            lead="Open a position, shove the price out of its range, and watch two chains put it back. You sign nothing after the swap."
          >
            <TryIt />
          </Section>

          <Section
            id="log"
            className="border-t border-hairline"
            eyebrow="03 · Reactive log"
            title="What the reactive contract is thinking"
            lead="Its decisions, as it logs them on Lasna. Every line is a transaction."
          >
            <Activity />
          </Section>

          <Section
            id="proof"
            className="border-t border-hairline"
            eyebrow="04 · Proof"
            title="Measured, and refused on purpose"
            lead="Doing nothing is half the job, so the refusals are proven on-chain too."
          >
            {sum && (
              <Card flush className="mb-4 overflow-hidden">
                <div className="grid grid-cols-2 lg:grid-cols-4">
                  {[
                    <Stat key="p" label="90th percentile loop" value={s1(sum.loopP90Ms)} note={`fastest ${s1(sum.loopMinMs)}`} />,
                    <Stat key="g" label="Callback gas, median" value={sum.callbackGasMedian?.toLocaleString("en-US") ?? "–"} note="exit, swap and re-mint in one call" />,
                    <Stat key="l" label="lREACT per loop" value={perLoop ? perLoop.toFixed(3) : "–"} note="everything the run cost, over its loops" />,
                    <Stat
                      key="e"
                      label="Base ETH per callback"
                      value={(Number(sum.costs.ethSpentByVaultOnCallbacks) / sum.rebalanced).toFixed(7)}
                      note="paid by the vault"
                    />,
                  ].map((s, i) => (
                    <div
                      key={i}
                      className={`px-5 py-5 sm:px-6 ${i % 2 === 1 ? "border-l border-hairline" : ""} ${i >= 2 ? "border-t border-hairline lg:border-t-0" : ""} ${i === 2 ? "lg:border-l" : ""}`}
                    >
                      {s}
                    </div>
                  ))}
                </div>
                <div className="border-t border-hairline px-5 py-4 sm:px-6">
                  <p className="text-xs leading-relaxed text-muted">
                    Loop time is the callback&apos;s block time minus the swap&apos;s, both on Base Sepolia. The Lasna hop is not timed separately: its
                    timestamps are whole seconds and not synchronised with Base.
                  </p>
                  <details className="group mt-3">
                    <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg py-1 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
                      <IconArrowRight size={14} className="transition-transform group-open:rotate-90" />
                      All {sum.loops} loops, every hash
                    </summary>
                    <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
                      <table className="w-full min-w-[620px] text-left text-sm tnum">
                        <thead>
                          <tr className="border-b border-hairline bg-surface-2/50 text-xs text-muted">
                            <th className="py-2.5 pl-4 pr-3 font-medium">Loop</th>
                            <th className="py-2.5 pr-3 font-medium">Position</th>
                            <th className="py-2.5 pr-3 font-medium">Swap · Base</th>
                            <th className="py-2.5 pr-3 font-medium">Decision · Lasna</th>
                            <th className="py-2.5 pr-3 font-medium">Re-centre · Base</th>
                            <th className="py-2.5 pr-4 text-right font-medium">Time</th>
                          </tr>
                        </thead>
                        <tbody>
                          {loops?.loops.map((l, i) => (
                            <tr key={l.swap.tx} className="border-b border-hairline last:border-0">
                              <td className="py-2 pl-4 pr-3 text-muted">{i + 1}</td>
                              <td className="py-2 pr-3 text-ink-2">
                                #{l.positionId} <span className="text-muted">{l.direction}</span>
                              </td>
                              <td className="py-2 pr-3">
                                <TxChip href={explorer.baseTx(l.swap.tx)}>{short(l.swap.tx)}</TxChip>
                              </td>
                              <td className="py-2 pr-3">{l.reaction && <TxChip href={explorer.lasnaTx(l.reaction.tx)}>{short(l.reaction.tx)}</TxChip>}</td>
                              <td className="py-2 pr-3">{l.callback && <TxChip href={explorer.baseTx(l.callback.tx)}>{short(l.callback.tx)}</TxChip>}</td>
                              <td className="py-2 pr-4 text-right font-medium text-ink">{s1(l.loopMs)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                </div>
              </Card>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              {proofs?.wick?.passed && (
                <Proof
                  title="A wick is ignored"
                  evidence={<Evs events={proofs.wick.reactiveEvents} />}
                >
                  The price left the range and came back 10 s later, inside the {proofs.wick.dwellSeconds} s dwell. The contract started a clock, saw the
                  return, and stopped it. No callback.
                </Proof>
              )}
              {proofs?.dwell?.passed && (
                <Proof
                  title="A real move is acted on, without another swap"
                  evidence={
                    <>
                      <Evs events={proofs.dwell.reactiveEvents} />
                      {proofs.dwell.rebalancedTx && (
                        <TxChip href={explorer.baseTx(proofs.dwell.rebalancedTx)} title="Rebalanced on Base">
                          Rebalanced
                        </TxChip>
                      )}
                    </>
                  }
                >
                  The price left and stayed. After {proofs.dwell.dwellSeconds} s a Cron tick asked for the re-centre
                  {proofs.dwell.dwellOnLasnaMs ? ` (${proofs.dwell.dwellOnLasnaMs / 1000} s after leaving, on Lasna's clock)` : ""}.
                </Proof>
              )}
              {budgetProofs.length > 0 && (
                <Proof
                  title="The daily budget holds"
                  evidence={budgetProofs.map((b) => (
                    <TxChip key={b.positionId} href={explorer.lasnaTx(b.budgetExhaustedTx!)} title="BudgetExhausted on Lasna">
                      #{b.positionId} BudgetExhausted
                    </TxChip>
                  ))}
                >
                  Ten re-ranges a day per demo position. The eleventh move was refused on Lasna, with no callback requested, for both positions in the run.
                </Proof>
              )}
              {proofs?.notProxy?.passed && (
                <Proof
                  title="Only Reactive can trigger it"
                  evidence={
                    <TxChip href={explorer.baseTx(proofs.notProxy.tx)} title="Reverted call">
                      reverted {short(proofs.notProxy.tx)}
                    </TxChip>
                  }
                >
                  Calling <code className="rounded bg-surface-2 px-1 py-px font-mono text-[13px] text-ink">rebalance()</code> from any other address
                  reverts on-chain.
                </Proof>
              )}
              <Proof
                title="Tested against itself"
                wide
                evidence={
                  <>
                    <TxChip href={`${REPO}/tree/main/contracts/test`}>contracts/test</TxChip>
                    <TxChip href={`${REPO}/blob/main/mutation.json`}>mutation.json</TxChip>
                  </>
                }
              >
                77 Foundry tests; the vault&apos;s run against a fork of the real Uniswap v3 deployment on Base Sepolia. Then the contracts were broken
                on purpose, one small change at a time: of 52 mutants the tests caught 51, and none survived. The remaining one changes nothing a test
                could observe.
              </Proof>
            </div>
          </Section>

          <Section id="how" className="border-t border-hairline" eyebrow="05 · How it works" title="How one loop works">
            <ol className="grid items-stretch gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr]">
              <HowStep n="1" where="Base Sepolia" title="A swap moves the price">
                Any swap in the pool emits a <Code>Swap</Code> event carrying the new tick. Rangekeeper adds nothing here.
              </HowStep>
              <Connector />
              <HowStep n="2" where="Reactive Lasna" title="The contract decides">
                <Code>react()</Code> compares the tick with each range it watches. Out of range starts a dwell; a short spike is ignored. When the dwell is
                up and the daily budget allows, it requests a callback. It rents the Cron clock only while a dwell is running, and drops the pool
                subscription when nothing is armed.
              </HowStep>
              <Connector />
              <HowStep n="3" where="Base Sepolia" title="The vault re-centres">
                It re-reads the price itself before acting, so an out-of-date request does nothing. Then: withdraw, collect fees and pay them out, swap to
                the new ratio, mint a fresh range around the current price.
              </HowStep>
            </ol>
            <p className="mt-4 flex items-start gap-2 text-sm text-ink-2">
              <IconArrowRight size={16} className="mt-0.5 shrink-0 rotate-180 text-muted" />
              <span>
                The vault&apos;s <Code>Rebalanced</Code> event flows back to Lasna, so the watcher always knows the range it is guarding.
              </span>
            </p>
          </Section>

          <Section id="contracts" className="border-t border-hairline" eyebrow="06 · Contracts" title="Contracts and funding">
            <Card flush className="overflow-hidden">
              <Funding lreactPerLoop={perLoop} />
              <ul className="divide-y divide-hairline border-t border-hairline">
                <AddressRow label="RangekeeperReactive" chain="Lasna" href={explorer.lasnaAddr(addr.reactive)} a={addr.reactive} />
                <AddressRow label="RangekeeperVault" chain="Base Sepolia" href={explorer.baseAddr(addr.vault)} a={addr.vault} />
                <AddressRow label="RangekeeperTryout, this demo" chain="Base Sepolia" href={explorer.baseAddr(addr.tryout)} a={addr.tryout} />
                <AddressRow label="Demo pool, Uniswap v3 0.3%" chain="Base Sepolia" href={explorer.baseAddr(addr.pool)} a={addr.pool} />
              </ul>
            </Card>
          </Section>

          <Section id="limits" className="border-t border-hairline" eyebrow="07 · Limits" title="What it doesn't do yet">
            <Card>
              <ul className="grid gap-x-10 gap-y-5 md:grid-cols-2">
                {[
                  "Testnet only and unaudited. The pool's tokens are free test tokens.",
                  "Re-centring is not free money. Each one locks in the loss from the move, and swaps part of the position through the pool. The dwell and the daily budget exist to keep that from happening on noise; choosing good settings is still the owner's job.",
                  "No TWAP check yet. The vault re-reads the spot price and stops each of its own swaps at about 1% of price movement (four swaps at most per re-range), but it mints with no minimum amounts, so someone able to move the pool could still sandwich a re-range.",
                  "If a re-mint fails, the vault keeps the funds for the owner. Should the price then return to the old range, they sit idle until it leaves again or the owner closes the position.",
                  "The watcher handles at most 16 positions at a time, anyone can arm one, and our contracts pay for everyone's loops. That suits a demo. A real deployment would have each owner prepay for their own.",
                ].map((t, i) => (
                  <li key={i} className="grid grid-cols-[24px_1fr] gap-3 text-sm leading-relaxed text-ink-2">
                    <span className="mt-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-surface-2 text-muted">
                      <IconAlert size={13} />
                    </span>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </Section>
        </div>
      </main>

      <footer className="border-t border-hairline">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:flex-row sm:items-start sm:justify-between sm:px-8">
          <div className="max-w-sm">
            <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <Logo /> Rangekeeper
            </p>
            <p className="mt-2 text-sm text-ink-2">Built for the Reactive Omni Buildathon, Set It and Forget It track. Testnet only, unaudited.</p>
          </div>
          <nav aria-label="Links" className="grid grid-cols-2 gap-x-10 gap-y-2 text-sm">
            <FooterLink href={REPO}>Source code</FooterLink>
            <FooterLink href={explorer.lasnaAddr(addr.reactive)}>Reactive contract</FooterLink>
            <FooterLink href="https://dev.reactive.network/">Reactive Network docs</FooterLink>
            <FooterLink href={explorer.baseAddr(addr.vault)}>Vault on Basescan</FooterLink>
          </nav>
        </div>
      </footer>
    </>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-surface-2 px-1 py-px font-mono text-[13px] text-ink">{children}</code>;
}

function Proof({ title, children, evidence, wide }: { title: string; children: React.ReactNode; evidence?: React.ReactNode; wide?: boolean }) {
  return (
    <Card className={`flex flex-col ${wide ? "md:col-span-2" : ""}`}>
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-good-wash text-good-ink">
          <IconShield size={17} />
        </span>
        <div className="min-w-0">
          <h3 className="pt-1 text-[15px] font-semibold text-ink">{title}</h3>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">{children}</p>
        </div>
      </div>
      {evidence && <div className="mt-4 flex flex-wrap gap-1.5 border-t border-hairline pt-4 sm:pl-11">{evidence}</div>}
    </Card>
  );
}

function Evs({ events }: { events: { name: string; tx: string }[] }) {
  return (
    <>
      {events.map((e, i) => (
        <TxChip key={`${e.name}${i}`} href={explorer.lasnaTx(e.tx)} title={`${e.name} on Lasna`}>
          {e.name}
        </TxChip>
      ))}
    </>
  );
}

function HowStep({ n, where, title, children }: { n: string; where: string; title: string; children: React.ReactNode }) {
  return (
    <li className="card flex flex-col rounded-2xl p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-xs font-semibold text-page">{n}</span>
        <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] uppercase tracking-wide text-muted">{where}</span>
      </div>
      <h3 className="mt-4 text-base font-semibold text-ink">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">{children}</p>
    </li>
  );
}

function Connector() {
  return (
    <li aria-hidden className="flex items-center justify-center text-muted md:px-1">
      <IconArrowRight size={18} className="rotate-90 md:rotate-0" />
    </li>
  );
}

function AddressRow({ label, chain, href, a }: { label: string; chain: string; href: string; a: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5 sm:flex-nowrap sm:px-6">
      <div className="flex min-w-0 items-center gap-2 sm:w-[300px] sm:shrink-0">
        <span className="truncate text-sm font-medium text-ink">{label}</span>
        <span className="shrink-0 rounded bg-surface-2 px-1.5 py-px font-mono text-[10.5px] uppercase tracking-wide text-muted">{chain}</span>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <a href={href} target="_blank" rel="noreferrer" className="ext min-w-0 truncate font-mono text-[13px]">
          {a}
        </a>
        <CopyButton value={a} label={`${label} address`} />
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${label} in the explorer`}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-ink"
        >
          <IconExternal size={14} />
        </a>
      </div>
    </li>
  );
}

function FooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-ink-2 transition-colors hover:text-ink">
      {children}
      <IconExternal size={12} className="opacity-60" />
    </a>
  );
}
