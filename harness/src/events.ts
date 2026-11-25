// Print the reactive contract's recent decisions on Lasna: `npm run events -- [blocks=300]`
import { addr, decodeReactive, explorer, reactive } from "./common.js";

const head = await reactive.getBlockNumber();
const span = BigInt(process.argv[2] ?? 300);
const logs = await reactive.getLogs({ address: addr.reactive, fromBlock: head - span, toBlock: head });
const times = new Map<bigint, number>();

for (const l of decodeReactive(logs)) {
  const bn = l.blockNumber!;
  if (!times.has(bn)) times.set(bn, Number((await reactive.getBlock({ blockNumber: bn })).timestamp));
  const args = Object.entries((l.args ?? {}) as Record<string, unknown>)
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
  const t = new Date(times.get(bn)! * 1000).toISOString().slice(11, 19);
  console.log(`${t}  ${(l.eventName ?? "?").padEnd(18)} ${args.padEnd(44)} ${explorer.lasna(l.transactionHash!)}`);
}
