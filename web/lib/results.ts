import loopsJson from "@/data/loops.json";
import proofsJson from "@/data/proofs.json";

export interface LoopsFile {
  generatedAt: string;
  summary: {
    loops: number;
    rebalanced: number;
    loopMedianMs: number | null;
    loopP90Ms: number | null;
    loopMinMs: number | null;
    loopMaxMs: number | null;
    callbackGasMedian: number | null;
    budgetRefusals: number;
    costs: { lreactSpentByReactive: string; ethSpentByVaultOnCallbacks: string; ethSpentByHarnessOnGas: string };
  };
  budgetRefusals: { positionId: string; nudgeTx: string; budgetExhaustedTx?: string; requested: boolean }[];
  loops: {
    positionId: string;
    direction: string;
    outcome: string;
    loopMs?: number;
    swap: { tx: string; fromTick: number; toTick: number };
    reaction?: { tx: string };
    callback?: { tx: string; newLower?: number; newUpper?: number; gasUsed?: string };
  }[];
}
export interface ProofsFile {
  wick?: { positionId: string; dwellSeconds: number; outTx: string; backTx: string; reactiveEvents: { name: string; tx: string }[]; passed: boolean };
  dwell?: { positionId: string; dwellSeconds: number; outTx: string; reactiveEvents: { name: string; tx: string }[]; rebalancedTx?: string; dwellOnLasnaMs?: number; passed: boolean };
  notProxy?: { tx: string; status: string; passed: boolean };
}

export const loops = loopsJson as unknown as LoopsFile | null;
export const proofs = proofsJson as unknown as ProofsFile | null;
