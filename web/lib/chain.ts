import { createPublicClient, defineChain, http, parseEventLogs, type Address, type Hash, type Log } from "viem";
import { baseSepolia } from "viem/chains";

import deployments from "@/data/deployments.json";
import {
  poolAbi,
  rangekeeperReactiveAbi,
  rangekeeperTryoutAbi,
  rangekeeperVaultAbi,
} from "./abis";

export { poolAbi, rangekeeperReactiveAbi, rangekeeperTryoutAbi, rangekeeperVaultAbi };

export const lasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "lREACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: ["https://lasna-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "Reactscan", url: "https://lasna.reactscan.net" } },
});
export { baseSepolia };

export const base = createPublicClient({ chain: baseSepolia, transport: http("https://sepolia.base.org") });
export const reactive = createPublicClient({ chain: lasna, transport: http() });

export const addr = {
  vault: deployments.base.vault as Address,
  tryout: deployments.base.tryout as Address,
  pool: deployments.base.pool as Address,
  rkETH: deployments.base.rkETH as Address,
  rkUSD: deployments.base.rkUSD as Address,
  callbackProxy: deployments.base.callbackProxy as Address,
  positionManager: deployments.base.positionManager as Address,
  reactive: deployments.lasna.reactive as Address,
  baseDeployBlock: BigInt(deployments.base.deployBlock),
  lasnaDeployBlock: BigInt(deployments.lasna.deployBlock),
  ethIsToken0: deployments.base.ethIsToken0,
};

export const explorer = {
  baseTx: (h: string) => `https://sepolia.basescan.org/tx/${h}`,
  baseAddr: (a: string) => `https://sepolia.basescan.org/address/${a}`,
  lasnaTx: (h: string) => `https://lasna.reactscan.net/tx/${h}`,
  lasnaAddr: (a: string) => `https://lasna.reactscan.net/address/${a}`,
};

export const short = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;

/** rkUSD per rkETH at a tick (both tokens have 18 decimals). */
export function priceAt(tick: number): number {
  const p = Math.pow(1.0001, tick);
  return addr.ethIsToken0 ? p : 1 / p;
}

export const fmtPrice = (p: number) =>
  p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const decodeVault = (logs: Log[]) => parseEventLogs({ abi: rangekeeperVaultAbi, logs });
export const decodeReactive = (logs: Log[]) => parseEventLogs({ abi: rangekeeperReactiveAbi, logs });
export const decodeTryout = (logs: Log[]) => parseEventLogs({ abi: rangekeeperTryoutAbi, logs });

/** Base Sepolia blocks come every ~200 ms; its RPC returns `timestampMs` next to the usual seconds. */
export async function baseBlockTimeMs(blockNumber: bigint): Promise<number> {
  const raw = (await base.request({
    method: "eth_getBlockByNumber",
    params: [`0x${blockNumber.toString(16)}`, false],
  })) as { timestamp: string; timestampMs?: string } | null;
  if (!raw) throw new Error(`block ${blockNumber} not found`);
  return raw.timestampMs ? Number(BigInt(raw.timestampMs)) : Number(BigInt(raw.timestamp)) * 1000;
}

export async function lasnaBlockTimeMs(blockNumber: bigint): Promise<number> {
  const b = await reactive.getBlock({ blockNumber });
  return Number(b.timestamp) * 1000;
}

/** Base Sepolia's public RPC serves eth_getLogs over at most 200 blocks; stay under it. */
const BASE_LOG_SPAN = 150n;
/** Lasna allows 30,000 blocks per eth_getLogs (about 9 hours at ~1.1 s blocks). */
const LASNA_LOG_SPAN = 29_000n;

export async function getLogsSince(
  chain: "base" | "lasna",
  address: Address,
  fromBlock: bigint,
): Promise<{ logs: Log[]; head: bigint }> {
  const client = chain === "base" ? base : reactive;
  const span = chain === "base" ? BASE_LOG_SPAN : LASNA_LOG_SPAN;
  const head = await client.getBlockNumber();
  const logs: Log[] = [];
  for (let from = fromBlock; from <= head; from += span + 1n) {
    const to = from + span > head ? head : from + span;
    logs.push(...(await client.getLogs({ address, fromBlock: from, toBlock: to })));
  }
  return { logs, head };
}

export type TxHash = Hash;
