import { Activity } from "@/components/activity";
import { Funding } from "@/components/funding";
import { LivePool } from "@/components/live-pool";
import { TryIt } from "@/components/try-it";
import { Card, Ext, SectionTitle, Stat } from "@/components/ui";
import { addr, explorer, short } from "@/lib/chain";
import { loops, proofs } from "@/lib/results";

const s1 = (ms: number | null | undefined) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)} s`);

export default function Page() {
  const sum = loops?.summary ?? null;
  const perLoop = sum && sum.rebalanced ? Number(sum.costs.lreactSpentByReactive) / sum.rebalanced : null;
  return (
    <main className="mx-auto max-w-5xl px-4 pb-24 sm:px-6">
      <header className="flex items-center justify-between py-6">
        <p className="text-base font-semibold tracking-tight">Rangekeeper</p>
        <nav className="flex gap-5 text-sm text-ink-2">
          <a href="#try" className="hover:text-ink">Try it</a>
          <a href="#proof" className="hover:text-ink">Proof</a>
          <a href="#how" className="hover:text-ink">How</a>
        </nav>
      </header>

      <section className="grid gap-8 py-10 sm:py-14 lg:grid-cols-[1.5fr_1fr] lg:items-end">
        <div>
          <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">
            A Uniswap position that keeps itself in range.
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-2">
            I follow DeFi closely but never became an LP, because a concentrated position stops earning the moment the price walks out of it, and I
            won&apos;t sit watching a chart. Rangekeeper does the watching on Reactive Network. It re-centres the position on Base and sends the fees to
            my wallet. No bot, no server, nothing of mine running.
          </p>
        </div>
        {sum && (
          <div className="lg:text-right">
            <p className="text-sm text-ink-2">From swap to re-centred, median</p>
            <p className="text-6xl font-semibold tracking-tight">{s1(sum.loopMedianMs)}</p>
            <p className="mt-1 text-sm text-muted">
              {sum.rebalanced} of {sum.loops} live loops re-centred, slowest {s1(sum.loopMaxMs)}
            </p>
          </div>
        )}
      </section>

      <section id="live" className="scroll-mt-6 py-6">
        <SectionTitle title="Live on Base Sepolia">
          Each band is a position the vault is looking after. The line is the pool&apos;s price right now.
        </SectionTitle>
        <LivePool />
      </section>

      <section id="try" className="scroll-mt-6 py-10">
        <SectionTitle title="Try it: three wallet clicks, then hands off">
          Open a position, shove the price out of its range, and watch two chains put it back. You sign nothing after the swap.
        </SectionTitle>
        <TryIt />
      </section>

      <section className="py-6">
        <SectionTitle title="What the reactive contract is thinking">
          Its decisions, as it logs them on Lasna. Every line is a transaction.
        </SectionTitle>
        <Activity />
      </section>

      <section id="proof" className="scroll-mt-6 py-10">
        <SectionTitle title="Measured, and refused on purpose">
          Doing nothing is half the job, so the refusals are proven on-chain too.
        </SectionTitle>
        {sum ? (
          <Card className="mb-5">
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
              <Stat label="90th percentile loop" value={s1(sum.loopP90Ms)} note={`fastest ${s1(sum.loopMinMs)}`} />
              <Stat label="Callback gas, median" value={sum.callbackGasMedian?.toLocaleString("en-US") ?? "–"} note="exit, swap and re-mint in one call" />
              <Stat label="lREACT per loop" value={perLoop ? perLoop.toFixed(3) : "–"} note="everything the run cost, over its loops" />
              <Stat label="Base ETH per callback" value={`${(Number(sum.costs.ethSpentByVaultOnCallbacks) / sum.rebalanced).toFixed(7)}`} note="paid by the vault" />
            </div>
            <p className="mt-5 text-xs leading-relaxed text-muted">
              Loop time is the callback&apos;s block time minus the swap&apos;s, both on Base Sepolia. The Lasna hop is not timed separately: its
              timestamps are whole seconds and not synchronised with Base.
            </p>
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium">All {sum.loops} loops, every hash</summary>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm tnum">
                  <thead className="text-xs text-muted">
                    <tr className="border-b border-hairline">
                      <th className="py-2 pr-3 font-medium">Loop</th>
                      <th className="py-2 pr-3 font-medium">Position</th>
                      <th className="py-2 pr-3 font-medium">Swap (Base)</th>
                      <th className="py-2 pr-3 font-medium">Decision (Lasna)</th>
                      <th className="py-2 pr-3 font-medium">Re-centre (Base)</th>
                      <th className="py-2 text-right font-medium">Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loops?.loops.map((l, i) => (
                      <tr key={l.swap.tx} className="border-b border-hairline last:border-0">
                        <td className="py-1.5 pr-3 text-ink-2">{i + 1}</td>
                        <td className="py-1.5 pr-3 text-ink-2">#{l.positionId} {l.direction}</td>
                        <td className="py-1.5 pr-3"><Ext href={explorer.baseTx(l.swap.tx)}>{short(l.swap.tx)}</Ext></td>
                        <td className="py-1.5 pr-3">{l.reaction && <Ext href={explorer.lasnaTx(l.reaction.tx)}>{short(l.reaction.tx)}</Ext>}</td>
                        <td className="py-1.5 pr-3">{l.callback && <Ext href={explorer.baseTx(l.callback.tx)}>{short(l.callback.tx)}</Ext>}</td>
                        <td className="py-1.5 text-right text-ink-2">{s1(l.loopMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </Card>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          {proofs?.wick?.passed && (
            <Proof title="A wick is ignored">
              The price left the range and came back 10 s later, inside the {proofs.wick.dwellSeconds} s dwell. The contract started a clock, saw the
              return, and stopped it. No callback.{" "}
              <Evs events={proofs.wick.reactiveEvents} />
            </Proof>
          )}
          {proofs?.dwell?.passed && (
            <Proof title="A real move is acted on, without another swap">
              The price left and stayed. After {proofs.dwell.dwellSeconds} s a Cron tick asked for the re-centre
              {proofs.dwell.dwellOnLasnaMs ? ` (${proofs.dwell.dwellOnLasnaMs / 1000} s after leaving, on Lasna's clock)` : ""}.{" "}
              <Evs events={proofs.dwell.reactiveEvents} />
              {proofs.dwell.rebalancedTx && <> · Rebalanced <Ext href={explorer.baseTx(proofs.dwell.rebalancedTx)}>{short(proofs.dwell.rebalancedTx)}</Ext></>}
            </Proof>
          )}
          {loops && loops.budgetRefusals.filter((b) => b.budgetExhaustedTx && !b.requested).length > 0 && (
            <Proof title="The daily budget holds">
              Ten re-ranges a day per demo position. The eleventh move was refused on Lasna, with no callback requested, for both positions in the run:{" "}
              {loops.budgetRefusals.filter((b) => b.budgetExhaustedTx && !b.requested).map((b, i) => (
                <span key={b.positionId}>{i > 0 && ", "}#{b.positionId} <Ext href={explorer.lasnaTx(b.budgetExhaustedTx!)}>{short(b.budgetExhaustedTx!)}</Ext></span>
              ))}
            </Proof>
          )}
          {proofs?.notProxy?.passed && (
            <Proof title="Only Reactive can trigger it">
              Calling <code className="font-mono text-[13px]">rebalance()</code> from any other address reverts on-chain:{" "}
              <Ext href={explorer.baseTx(proofs.notProxy.tx)}>{short(proofs.notProxy.tx)}</Ext>
            </Proof>
          )}
        </div>
      </section>

      <section id="how" className="scroll-mt-6 py-10">
        <SectionTitle title="How one loop works" />
        <ol className="grid gap-4 md:grid-cols-3">
          <HowStep n="1" where="Base Sepolia" title="A swap moves the price">
            Any swap in the pool emits a <code className="font-mono text-[13px]">Swap</code> event carrying the new tick. Rangekeeper adds nothing here.
          </HowStep>
          <HowStep n="2" where="Reactive Lasna" title="The contract decides">
            <code className="font-mono text-[13px]">react()</code> compares the tick with each range it watches. Out of range starts a dwell; a short
            spike is ignored. When the dwell is up and the daily budget allows, it requests a callback. It rents the Cron clock only while a dwell is
            running, and drops the pool subscription when nothing is armed.
          </HowStep>
          <HowStep n="3" where="Base Sepolia" title="The vault re-centres">
            It re-reads the price itself before acting, so an out-of-date request does nothing. Then: withdraw, collect fees and pay them out, swap to
            the new ratio, mint a fresh range around the current price.
          </HowStep>
        </ol>
      </section>

      <section className="py-10">
        <SectionTitle title="Contracts and funding" />
        <Card className="space-y-6">
          <Funding lreactPerLoop={perLoop} />
          <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
            <Address label="RangekeeperReactive (Lasna)" href={explorer.lasnaAddr(addr.reactive)} a={addr.reactive} />
            <Address label="RangekeeperVault" href={explorer.baseAddr(addr.vault)} a={addr.vault} />
            <Address label="RangekeeperTryout (this demo)" href={explorer.baseAddr(addr.tryout)} a={addr.tryout} />
            <Address label="Demo pool, Uniswap v3 0.3%" href={explorer.baseAddr(addr.pool)} a={addr.pool} />
          </dl>
        </Card>
      </section>

      <section className="py-10">
        <SectionTitle title="Limits">
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            <li>Testnet only and unaudited. The pool&apos;s tokens are free test tokens.</li>
            <li>
              Re-centring is not free money. Each one locks in the loss from the move, and swaps part of the position through the pool. The dwell and the
              daily budget exist to keep that from happening on noise; choosing good settings is still the owner&apos;s job.
            </li>
            <li>
              No TWAP check yet. The vault re-reads the spot price and stops each of its own swaps at about 1% of price movement (four swaps at most per
              re-range), but it mints with no minimum amounts, so someone able to move the pool could still sandwich a re-range.
            </li>
            <li>
              If a re-mint fails, the vault keeps the funds for the owner. Should the price then return to the old range, they sit idle until it leaves
              again or the owner closes the position.
            </li>
            <li>
              The watcher handles at most 16 positions at a time, anyone can arm one, and our contracts pay for everyone&apos;s loops. That suits a demo. A
              real deployment would have each owner prepay for their own.
            </li>
          </ul>
        </SectionTitle>
      </section>
    </main>
  );
}

function Proof({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <h3 className="text-[15px] font-semibold">
        <span className="mr-1.5 text-good-ink">✓</span>
        {title}
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">{children}</p>
    </Card>
  );
}

function Evs({ events }: { events: { name: string; tx: string }[] }) {
  return (
    <>
      {events.map((e, i) => (
        <span key={`${e.name}${i}`}>
          {i > 0 && " · "}
          <Ext href={explorer.lasnaTx(e.tx)}>{e.name}</Ext>
        </span>
      ))}
    </>
  );
}

function HowStep({ n, where, title, children }: { n: string; where: string; title: string; children: React.ReactNode }) {
  return (
    <li className="rounded-2xl border border-ring bg-surface p-5">
      <p className="text-xs text-muted">
        {n} · {where}
      </p>
      <h3 className="mt-1 text-[15px] font-semibold">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">{children}</p>
    </li>
  );
}

function Address({ label, href, a }: { label: string; href: string; a: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="truncate font-mono text-[13px]">
        <Ext href={href}>{a}</Ext>
      </dd>
    </div>
  );
}
