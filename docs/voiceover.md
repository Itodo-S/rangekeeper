# Voice-over: your voice first, then an AI narrator

The opening is yours, recorded in your own voice. From 0:20 an AI narrator takes over, one clip per scene, so each clip can be dropped onto its scene in the editor and nudged to fit. The narrator speaks about Rangekeeper rather than as "I", so it doesn't sound like a second you.

Record the screen first, with no sound, following `video-script.md`. Then place each clip where its scene starts.

## 0:00 · Your voice

> I follow DeFi closely, but I've never been an LP. With concentrated liquidity you stop earning the moment the price leaves your range, and I'm not going to watch a chart all day. So I built Rangekeeper. Here's how it works.

## AI narrator clips

**Clip 1 · 0:20 · the live chart**

> This is a real Uniswap v3 pool on Base Sepolia. The line is the price, and every position Rangekeeper looks after shows up as a band.

**Clip 2 · 0:30 · connect and open a position**

> One transaction opens a demo position and hands it to Rangekeeper. Within seconds, the reactive contract on Lasna, Reactive Network's testnet, starts watching it.

**Clip 3 · 0:50 · Price up 3%**

> Now we push the price out of the range. After this swap, nobody signs anything.

**Clip 4 · 1:00 · the three hops fill in**

> The swap lands on Base. The reactive contract sees it on Lasna, decides the position is out of range, and calls the vault back on Base. The vault collects the fees, sends them to the owner's wallet, and mints a fresh range around the new price. Swap to re-centred, usually in under two seconds, and every hop is a real transaction you can open.

**Clip 5 · 1:25 · the wick, with a 30 second wait**

> Markets wick. If Rangekeeper reacted to every spike, it would burn the owner's money. So this position waits thirty seconds. The price goes out, and straight back in. The contract starts a clock, sees the price return, and stands down. No callback.

**Clip 6 · 1:55 · the Reactive log**

> It rents the Cron clock only while it's timing something, and drops its pool subscription when nothing is armed. Idle, it costs nothing.

**Clip 7 · 2:10 · the Proof section**

> Twenty live loops, all re-centred, with a median of one point three seconds. The refusals are on-chain too: the wick, the eleventh move of the day, and a stranger trying to trigger it.

**Clip 8 · 2:30 · the Limits section**

> It's testnet only and unaudited, and re-centring isn't free money. The limits are written on the page. Thanks for watching.
