# Rangekeeper

**A Uniswap v3 position that keeps itself in range.** Reactive Network watches the pool. When the price leaves your range and stays out, your position is re-centred and the fees it earned go to your wallet. No bot, no server, nothing of yours running.

Entry for the Reactive Omni Buildathon, track **Set It and Forget It**.

**Live demo:** https://rangekeeper.vercel.app &nbsp;·&nbsp; **Video (2:20):** https://youtu.be/KRLjY0vqN-k

Open the live demo, connect any browser wallet on Base Sepolia, and the Try it panel takes three clicks: open a position, push the price, watch Reactive put it back.

## Why

I follow DeFi closely but never became an LP. A concentrated position stops earning the moment the price walks out of its range, and I won't sit watching a chart or pay for a keeper bot. Rangekeeper is the tool that would let me try.

## What happens in one loop

```mermaid
sequenceDiagram
    participant P as Uniswap v3 pool (Base Sepolia)
    participant R as RangekeeperReactive (Lasna)
    participant V as RangekeeperVault (Base Sepolia)
    P->>R: Swap event (carries the new tick)
    Note over R: Out of range? Start the dwell.<br/>Back in time? Stand down.<br/>Still out, and budget left? Act.
    R->>V: callback: rebalance(position, tick)
    Note over V: Re-read the price. Withdraw, pay out fees,<br/>swap to the new ratio, mint a fresh range.
    V->>R: Rebalanced event (the watcher learns the new range)
```

Nobody signs anything after the swap.

## What the reactive contract actually does

It is not a price alert with a callback attached. [`RangekeeperReactive`](contracts/src/RangekeeperReactive.sol) keeps its own state per position and decides:

| Situation | Decision | On-chain trace |
|---|---|---|
| Price leaves the range | Start counting the dwell | `OutOfRange` |
| It comes back before the dwell is up | Stand down, ask for nothing | `BackInRange` |
| It stays out | Ask the vault to re-centre. If no swap happens to wake it, a Cron tick does | `RebalanceRequested` |
| A request is already in flight | Wait; give up on it after 5 minutes | `RequestExpired` |
| The daily budget is spent | Refuse | `BudgetExhausted` |
| The vault declined or could not mint | Clear the request, keep watching | `RequestCleared` |

**It only rents what it needs.** Cron bills every tick, so it subscribes to Cron while a dwell is being timed and unsubscribes straight after. It subscribes to a pool when the first position in it is armed and drops it when the last one leaves. With nothing armed it costs nothing to keep alive.

**The vault does not take its word for it.** [`RangekeeperVault`](contracts/src/RangekeeperVault.sol) accepts callbacks only from Reactive's proxy and only for this reactive contract, re-reads the pool's price, and keeps its own copy of the daily budget. If a mint fails it keeps the funds for the owner instead of reverting. The owner can disarm at any time, whatever Reactive is doing.

## Measured

20 loops on the live contracts, from [`loops.json`](loops.json):

| | |
|---|---|
| Re-centred | 20 of 20 |
| Swap to re-centred | median 1.3 s, p90 1.6 s, slowest 1.8 s |
| Callback gas | median 762,190 |
| Reactive cost | 0.084 lREACT per loop (everything the run spent, over its loops) |
| Callback cost | 0.0000061 ETH per callback, paid by the vault |

Loop time is the callback's block time minus the swap's, both on Base Sepolia. The Lasna hop is not timed on its own: Lasna's stamps are whole seconds and not synchronised with Base.

*Correction on record:* in the first pass the harness attached the previous loop's Lasna transaction to 7 of the 20 loops, because the RPC's head lagged. The hops were re-derived from chain logs ([`recheck.ts`](harness/src/recheck.ts)); `loops.json` lists which ones. Loop times and gas were unaffected.

## Check it yourself

```bash
L=https://lasna-rpc.rnk.dev/
B=https://sepolia.base.org
R=0xa0d3ac8E9A8B192f3231980B21dB0E3753584347   # RangekeeperReactive, Lasna
V=0x7eCCd76D82C4391C71fC4781CE88F670e3F53573   # RangekeeperVault, Base Sepolia
```

**The two contracts trust only each other**
```bash
cast call $R "vault()(address)" --rpc-url $L              # -> the vault
cast call $V "_CALLBACK_SENDER()(address)" --rpc-url $B   # -> the reactive contract
cast call $V "_SERVICE_PROVIDER()(address)" --rpc-url $B  # -> Reactive's callback proxy
```

**One loop, three transactions**
```bash
cast receipt 0x5e2c285bcd9627ca6764a9a856a6f2b126f3a1ee0ec6df35b9ce032fa2dc288a --rpc-url $B  # swap
cast receipt 0x39d669fb6a601a7aa3ecb644b86933a513ee3b2ef35388ad083bd622d3cc75f8 --rpc-url $L  # OutOfRange + RebalanceRequested
cast receipt 0x3e8d477338ab4346a6b83509c282ff205f8f7a324b75f4770e9314513c1b7546 --rpc-url $B  # from the proxy: FeesHarvested + Rebalanced
```

**The refusals** ([`proofs.json`](proofs.json))

| Refusal | Transactions |
|---|---|
| A wick is ignored: out, then back 10 s later inside a 60 s dwell | [left](https://lasna.reactscan.net/tx/0x90b7a7fa7d4250a792247d46d4ce1f145da1484ddee122e0daece05ac5c66163) · [stood down](https://lasna.reactscan.net/tx/0x553bfff9dfc66617e9b9608116df39be9841d4cf3f5640ac670664104d79d58e) |
| A lasting move waits for the 30 s dwell, then a Cron tick acts | [left](https://lasna.reactscan.net/tx/0x9598572ac57141dc198c4cacf6a32abb400597c97bbda7a05a3228ceff3a7375) · [asked](https://lasna.reactscan.net/tx/0x8ce1fe8763657000fd44451247536e112db73d3d45e14797a7cba62f012444c5) · [re-centred](https://sepolia.basescan.org/tx/0x6ff9fb5a6800d45ce0a4913487998c53936249140d015e1c16785da3ebc34274) |
| The 11th move of the day is refused | [#6](https://lasna.reactscan.net/tx/0xe3a342287e3b5ebe628421176751d5cfe3107ced7e9eef68c14a6b20b0214006) · [#7](https://lasna.reactscan.net/tx/0x2f577f6af6405db4cf23ee49d9af718a0d0583d91fb80ca29a90c2b0e0aeea4a) |
| Calling `rebalance()` directly reverts | [reverted](https://sepolia.basescan.org/tx/0x354a529e400fb43ccba600b249b5ea283fc40ca45a1e24b432214198688da52a) |

**It costs nothing when idle** (with no position armed)
```bash
cast call $R "watchIds()(uint256[])" --rpc-url $L     # -> []
cast call $R "cronActive()(bool)" --rpc-url $L        # -> false
```

On 25 November its balance did not move by a single wei over the two hours between our last test and the next top-up.

## Tests

```bash
cd contracts && forge test    # 77 tests; the vault runs against a fork of the real Uniswap v3 on Base Sepolia
```

- **Reactive** (29): the state machine, with hand-made log records, plus a worst-case reaction under Lasna's 900k gas cap.
- **Vault and demo** (31, forked): guards, fees against principal, budgets, the swap cap, expiry and sweeping, and parking: if a re-mint fails, the funds are accounted for to the wei, can be withdrawn, and go back to work on the next callback.
- **Re-entrancy** (2, forked): a hostile token calls back into the vault mid-re-range and tries to draw on another owner's funds.
- **Full loop** (4, forked): the vault's real logs fed to the reactive contract, and its real callback payload fed back.
- **Range maths** (11, with fuzzing).

**Do the tests notice when a guard breaks?** [`mutate.py`](contracts/test/mutation/mutate.py) breaks the contracts in 52 ways, one at a time, in a throwaway copy: drop the dwell, let anyone trigger a re-range, pay principal out as fees, and so on. [`mutation.json`](mutation.json) names the test that caught each one.

| Caught | Survived | Cannot change behaviour |
|---|---|---|
| 51 | 0 | 1 (a redundant check, explained in the script) |

The first pass was worse: 12 survived. One removed the owner check on withdrawing lREACT, another lost the funds when a re-mint failed. The contracts had those guards, but no test would have noticed them going. A later mutant showed nothing proved that a hostile token could not re-enter and be paid twice, so that attack is now a test. The script counts a mutant as caught only when a test fails for its own reasons, not on compile errors or RPC trouble.

## Contracts

| Contract | Chain | Address |
|---|---|---|
| RangekeeperReactive | Lasna (5318007) | [`0xa0d3ac8E9A8B192f3231980B21dB0E3753584347`](https://lasna.reactscan.net/address/0xa0d3ac8E9A8B192f3231980B21dB0E3753584347) |
| RangekeeperVault | Base Sepolia (84532) | [`0x7eCCd76D82C4391C71fC4781CE88F670e3F53573`](https://sepolia.basescan.org/address/0x7eCCd76D82C4391C71fC4781CE88F670e3F53573) |
| RangekeeperTryout (demo) | Base Sepolia | [`0x1ccc0C372F13f5C64039a2522BEDbaA9E997893B`](https://sepolia.basescan.org/address/0x1ccc0C372F13f5C64039a2522BEDbaA9E997893B) |
| Demo pool, rkETH/rkUSD 0.3% | Base Sepolia | [`0x7473c0851e92CdCaF9e5A46643c94f28B70DB262`](https://sepolia.basescan.org/address/0x7473c0851e92CdCaF9e5A46643c94f28B70DB262) |

Built on `reactive-lib-omni`: `AbstractReactive`, `AbstractCallback`, `SYSTEM.requestCallbackV_1_0`.

## Run it

```bash
git clone --recurse-submodules <this repo> && cd rangekeeper

cd contracts && ./deploy.sh && ./export-abis.sh     # own deployment; see the header of deploy.sh for faucets
cd ../harness && npm i && cp .env.example .env      # a throwaway testnet key
npm run smoke                                       # one loop, every hash printed
npm run proofs && npm run loops -- 20               # the evidence above
cd ../web && npm i && npm run sync && npm run dev   # the page
```

## Limits

- **Testnet only, unaudited.** The demo pool's tokens are free to mint.
- **Re-centring is not free money.** Each one locks in the loss from the move and pays to swap. The dwell and the daily budget keep it from acting on noise, but choosing sensible settings is the owner's job. I have not shown that this beats a wide range left alone.
- **Sandwichable.** The vault trusts spot price at the moment it acts. There is no TWAP check, and mints have no minimum amounts. Each of its own swaps stops at about 1% of price movement, four at most per re-range.
- **Costs are shared.** Anyone can arm a position and our contracts pay for its loops, up to 16 positions at once. Those slots can be held by positions with no expiry. A real deployment would have each owner prepay.
- **A lost callback waits for the next swap.** The clock is off while a request is in flight, so recovery after the 5-minute timeout needs a swap in the pool.
- **A parked position can wait.** If a re-mint fails, the funds are kept for the owner and retried while the price stays outside the old range. If the price comes back inside it first, they sit idle until it leaves again or the owner disarms.
- **The deployer** can withdraw the reactive contract's lREACT, which would stop the watching. They cannot touch anyone's position.

## License

MIT, see [LICENSE](LICENSE).
