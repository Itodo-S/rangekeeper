import { formatEther } from "viem";
import {
  addr,
  base,
  harnessWallet,
  priceFromTick,
  rangekeeperReactiveAbi,
  rangekeeperVaultAbi,
  reactive,
  tick,
} from "./common.js";

const w = harnessWallet();
const SYSTEM = "0x8888888888888888888888888888888888888888" as const;
const debtAbi = [
  { type: "function", name: "debt", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
] as const;
const PROXY = "0x476F44b11F5C942c58f4c8E3d0300E5710743585" as const;

const [harnessEth, vaultEth, reactiveReact, reactiveDebt, vaultDebt, t, active, nextId, ids, cron] = await Promise.all([
  base.getBalance({ address: w.account.address }),
  base.getBalance({ address: addr.vault }),
  reactive.getBalance({ address: addr.reactive }),
  reactive.readContract({ address: SYSTEM, abi: debtAbi, functionName: "debt", args: [addr.reactive] }),
  base.readContract({ address: PROXY, abi: debtAbi, functionName: "debt", args: [addr.vault] }),
  tick(),
  base.readContract({ address: addr.vault, abi: rangekeeperVaultAbi, functionName: "activeCount" }),
  base.readContract({ address: addr.vault, abi: rangekeeperVaultAbi, functionName: "nextPositionId" }),
  reactive.readContract({ address: addr.reactive, abi: rangekeeperReactiveAbi, functionName: "watchIds" }),
  reactive.readContract({ address: addr.reactive, abi: rangekeeperReactiveAbi, functionName: "cronActive" }),
]);

console.log(`harness wallet   ${w.account.address}  ${formatEther(harnessEth)} ETH (Base Sepolia)`);
console.log(`vault            ${addr.vault}  ${formatEther(vaultEth)} ETH, callback debt ${formatEther(vaultDebt)}`);
console.log(`reactive         ${addr.reactive}  ${formatEther(reactiveReact)} lREACT, debt ${formatEther(reactiveDebt)}`);
console.log(`pool tick        ${t}  (~${priceFromTick(t).toFixed(2)} rkUSD per rkETH)`);
console.log(`vault positions  ${active} active of ${nextId} ever armed`);
console.log(`reactive watches [${ids.join(", ")}]  cron ${cron ? "ON" : "off"}`);
