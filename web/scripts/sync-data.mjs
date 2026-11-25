// Copies what the page needs from the rest of the repo into web/, so Vercel can build web/ on its own:
//   contracts/deployments/*.json  -> data/deployments.json
//   loops.json, proofs.json       -> data/ (measured runs from the harness)
//   harness/src/abis.ts           -> lib/abis.ts
// Run with `npm run sync` after a redeploy or a new harness run.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const web = new URL("../", import.meta.url);
const read = (rel) => JSON.parse(readFileSync(new URL(rel, root), "utf8"));

mkdirSync(new URL("data/", web), { recursive: true });

const deployments = {
  base: read("contracts/deployments/base-sepolia.json"),
  lasna: read("contracts/deployments/lasna.json"),
};
writeFileSync(new URL("data/deployments.json", web), JSON.stringify(deployments, null, 2) + "\n");
console.log("data/deployments.json");

for (const f of ["loops.json", "proofs.json"]) {
  const src = new URL(f, root);
  const dst = new URL(`data/${f}`, web);
  if (existsSync(src)) {
    copyFileSync(src, dst);
    console.log(`data/${f}`);
  } else if (!existsSync(dst)) {
    writeFileSync(dst, "null\n");
    console.log(`data/${f} (placeholder: run the harness first)`);
  }
}

copyFileSync(new URL("harness/src/abis.ts", root), new URL("lib/abis.ts", web));
console.log("lib/abis.ts");
