import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseEventLogs,
  type Address,
  type Hash,
  type Log,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

import {
  poolAbi,
  rangekeeperReactiveAbi,
  rangekeeperTryoutAbi,
  rangekeeperVaultAbi,
} from "./abis.js";

export { poolAbi, rangekeeperReactiveAbi, rangekeeperTryoutAbi, rangekeeperVaultAbi };

// -----------------------------------------------------------------------------------------------
// Chains and clients
// -----------------------------------------------------------------------------------------------

export const lasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "lREACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: ["https://lasna-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "Reactscan", url: "https://lasna.reactscan.net" } },
});

const BASE_RPC = process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org";

export const base = createPublicClient({ chain: baseSepolia, transport: http(BASE_RPC) });
export const reactive = createPublicClient({ chain: lasna, transport: http() });

export function harnessWallet() {
  const pk = process.env.HARNESS_PRIVATE_KEY as `0x${string}` | undefined;
  if (!pk) throw new Error("HARNESS_PRIVATE_KEY missing: run from harness/ so .env is loaded");
  const account = privateKeyToAccount(pk);
  return createWalletClient({ account, chain: baseSepolia, transport: http(BASE_RPC) });
}

// -----------------------------------------------------------------------------------------------
// Deployment
// -----------------------------------------------------------------------------------------------

const deploymentsDir = fileURLToPath(new URL("../../contracts/deployments/", import.meta.url));
const baseDep = JSON.parse(readFileSync(deploymentsDir + "base-sepolia.json", "utf8"));
const lasnaDep = JSON.parse(readFileSync(deploymentsDir + "lasna.json", "utf8"));

export const addr = {
  vault: baseDep.vault as Address,
  tryout: baseDep.tryout as Address,
  pool: baseDep.pool as Address,
  rkETH: baseDep.rkETH as Address,
  rkUSD: baseDep.rkUSD as Address,
  reactive: lasnaDep.reactive as Address,
  ethIsToken0: baseDep.ethIsToken0 as boolean,
};

export const explorer = {
  base: (tx: Hash) => `https://sepolia.basescan.org/tx/${tx}`,
  lasna: (tx: Hash) => `https://lasna.reactscan.net/tx/${tx}`,
};

// -----------------------------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------------------------

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Base Sepolia blocks come every ~200 ms; its RPC adds `timestampMs` next to the usual seconds. */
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

export async function tick(): Promise<number> {
  const s = await base.readContract({ address: addr.pool, abi: poolAbi, functionName: "slot0" });
  return Number(s[1]);
}

/** rkUSD per rkETH, from a tick. */
export function priceFromTick(t: number): number {
  const p = Math.pow(1.0001, t);
  return addr.ethIsToken0 ? p : 1 / p;
}

const LOG_CHUNK = 150n;

/** Poll `getLogs` in small windows until `match` returns something or the timeout hits. */
export async function waitForLog<T>(
  client: typeof base | typeof reactive,
  params: { address: Address; fromBlock: bigint },
  match: (logs: Log[]) => T | undefined,
  timeoutMs = 90_000,
  pollMs = 400,
): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs;
  let from = params.fromBlock;
  while (Date.now() < deadline) {
    const head = await client.getBlockNumber();
    // Base Sepolia's public RPC caps eth_getLogs at 200 blocks (~40 s of 200 ms blocks): walk in chunks.
    while (head >= from) {
      const to = head - from >= LOG_CHUNK ? from + LOG_CHUNK - 1n : head;
      const logs = await client.getLogs({ address: params.address, fromBlock: from, toBlock: to });
      const hit = match(logs);
      if (hit !== undefined) return hit;
      from = to + 1n;
    }
    await sleep(pollMs);
  }
  return undefined;
}

export function decodeReactive(logs: Log[]) {
  return parseEventLogs({ abi: rangekeeperReactiveAbi, logs, strict: false });
}

export function decodeVault(logs: Log[]) {
  return parseEventLogs({ abi: rangekeeperVaultAbi, logs, strict: false });
}

export function decodeTryout(logs: Log[]) {
  return parseEventLogs({ abi: rangekeeperTryoutAbi, logs, strict: false });
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}
