"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";

import { addr, base, poolAbi, rangekeeperReactiveAbi, rangekeeperVaultAbi, reactive } from "./chain";

const SYSTEM = "0x8888888888888888888888888888888888888888" as const;
const debtAbi = [
  { type: "function", name: "debt", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

export interface Position {
  id: bigint;
  owner: Address;
  harvestTo: Address;
  tickLower: number;
  tickUpper: number;
  halfWidth: number;
  minDwell: number;
  maxPerDay: number;
  countToday: number;
  rebalances: number;
  active: boolean;
  expiresAt: number;
  tokenId: bigint;
  fees0: bigint;
  fees1: bigint;
}

export interface LiveState {
  tick: number;
  baseBlock: bigint;
  lasnaBlock: bigint;
  positions: Position[]; // every position ever armed, newest first
  watchIds: bigint[];
  cronActive: boolean;
  reactiveBalance: bigint;
  reactiveDebt: bigint;
  vaultBalance: bigint;
  vaultDebt: bigint;
}

async function fetchLive(): Promise<LiveState> {
  const [slot0, last, baseBlock, vaultBalance, vaultDebt] = await Promise.all([
    base.readContract({ address: addr.pool, abi: poolAbi, functionName: "slot0" }),
    // The vault assigns ids with `++nextPositionId`, so this is the newest id (0 = none yet).
    base.readContract({ address: addr.vault, abi: rangekeeperVaultAbi, functionName: "nextPositionId" }),
    base.getBlockNumber(),
    base.getBalance({ address: addr.vault }),
    base.readContract({ address: addr.callbackProxy, abi: debtAbi, functionName: "debt", args: [addr.vault] }),
  ]);

  const ids = Array.from({ length: Number(last) }, (_, i) => last - BigInt(i));
  const [raw, lasna] = await Promise.all([
    ids.length
      ? base.multicall({
          allowFailure: false,
          contracts: ids.map((id) => ({
            address: addr.vault,
            abi: rangekeeperVaultAbi,
            functionName: "getPosition" as const,
            args: [id] as const,
          })),
        })
      : Promise.resolve([]),
    Promise.all([
      reactive.getBalance({ address: addr.reactive }),
      reactive.readContract({ address: SYSTEM, abi: debtAbi, functionName: "debt", args: [addr.reactive] }),
      reactive.readContract({ address: addr.reactive, abi: rangekeeperReactiveAbi, functionName: "watchIds" }),
      reactive.readContract({ address: addr.reactive, abi: rangekeeperReactiveAbi, functionName: "cronActive" }),
      reactive.getBlockNumber(),
    ]),
  ]);

  const positions: Position[] = raw.map((p, i) => ({
    id: ids[i],
    owner: p.owner,
    harvestTo: p.harvestTo,
    tickLower: p.tickLower,
    tickUpper: p.tickUpper,
    halfWidth: p.halfWidth,
    minDwell: p.minDwell,
    maxPerDay: p.maxPerDay,
    countToday: p.countToday,
    rebalances: p.rebalances,
    active: p.active,
    expiresAt: Number(p.expiresAt),
    tokenId: p.tokenId,
    fees0: p.fees0,
    fees1: p.fees1,
  }));

  const [reactiveBalance, reactiveDebt, watchIds, cronActive, lasnaBlock] = lasna;
  return {
    tick: slot0[1],
    baseBlock,
    lasnaBlock,
    positions,
    watchIds: [...watchIds],
    cronActive,
    reactiveBalance,
    reactiveDebt,
    vaultBalance,
    vaultDebt,
  };
}

export function useLive() {
  return useQuery({ queryKey: ["live"], queryFn: fetchLive, refetchInterval: 4_000 });
}

export const inRange = (p: Position, tick: number) => tick >= p.tickLower && tick < p.tickUpper;
