# Demo video: about 2:30 (limit 3:00)

Record the browser at 1280 px wide or more (so the Try it panel shows the loop beside the steps), in dark or light theme. Before starting: wallet on Base Sepolia with a little ETH, no position open, page loaded. Say it in your own words; these lines are only a guide. One take of the live part is worth more than polish: don't cut between the swap and the re-centre.

| Time | Show | Say |
|---|---|---|
| 0:00 | Top of the page | "I follow DeFi closely, but I've never been an LP. With concentrated liquidity you stop earning the moment the price leaves your range, and I'm not going to watch a chart all day. So I built Rangekeeper." |
| 0:20 | Scroll to the live chart | "This is a real Uniswap v3 pool on Base Sepolia. The line is the price. Every position Rangekeeper looks after shows up as a band." |
| 0:30 | Connect, pick **Act at once**, open a position, approve | "One transaction opens a position and hands it over. Lasna, Reactive's testnet, is watching it now." Wait for "Lasna watching" under the position. |
| 0:50 | Click **Price up 3%**, approve, then **hands off the mouse** | "I push the price out of my range. From here I sign nothing." |
| 1:00 | The three hops fill in on the right, under "The loop, as it happens" | "Swap on Base. The reactive contract decides on Lasna. The vault re-centres on Base, and my fees land in my wallet." Read the big timer on screen. Click the transaction chip on the Decide row so the Lasna transaction shows. |
| 1:25 | Click **Close position and return the NFT**. Open one with **Wait 30 s**. Price up, then straight back down | "Markets wick. If it reacted to every spike it would burn my money. Out, and back in: it starts a clock, sees the price return, and stands down. No callback." |
| 1:55 | The Reactive log section: CronStarted, CronStopped | "It rents the Cron clock only while it's timing something, and drops the pool subscription when nothing is armed. Idle, it costs nothing." |
| 2:10 | Proof section | "Twenty loops, all re-centred, median 1.3 seconds. And the refusals are on-chain too: the wick, the eleventh move of the day, and a stranger trying to trigger it." |
| 2:30 | Limits section | "It's testnet, it's unaudited, and re-centring isn't free money. The limits are written on the page. Thanks for watching." |

If a swap takes longer than usual, keep talking and wait: the page follows it for four minutes.
