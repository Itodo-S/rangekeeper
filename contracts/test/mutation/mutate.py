#!/usr/bin/env python3
"""Mutation tests: break one guard at a time and check that the suite notices.

    anvil --fork-url https://sepolia.base.org --port 8655 &      # optional, faster and steadier
    BASE_SEPOLIA_RPC=http://127.0.0.1:8655 python3 test/mutation/mutate.py [name ...]

Works on a throwaway copy, never on src/. A mutant counts as KILLED only when a test assertion fails:
compile errors are INVALID, and RPC or setUp() failures are retried, then INCONCLUSIVE.
Results go to ../mutation.json.
"""
import json, os, re, shutil, subprocess, sys, tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
R, V, T, M = "src/RangekeeperReactive.sol", "src/RangekeeperVault.sol", "src/RangekeeperTryout.sol", "src/libraries/RangeMath.sol"
SUITE = {R: "test/RangekeeperReactive.t.sol", V: "test/RangekeeperVault.fork.t.sol", T: "test/RangekeeperVault.fork.t.sol", M: "test/RangeMath.t.sol"}

# name, file, original (must occur exactly once), replacement, what it breaks
MUTANTS = [
    ("react-anyone", R, "function react(LogRecord calldata log) external onlySystem {", "function react(LogRecord calldata log) external {", "anyone may call react()"),
    ("wrong-chain", R, "if (log.chainId != originChainId) return;", "", "events from any chain are trusted"),
    ("fake-vault", R, "if (log.contractAddress != vault || vault == address(0)) return;", "", "any contract can pose as the vault"),
    ("fake-pool", R, "if (poolWatchCount[log.contractAddress] > 0) _onSwap(log);", "_onSwap(log);", "swaps from unwatched pools are processed"),
    ("cross-pool", R, "if (w.pool == pool) left = _evaluate", "left = _evaluate", "one pool's price moves another pool's positions"),
    ("cron-chain", R, "if (log.topic0 == CRON_TOPIC0 && log.chainId == block.chainid) _onCron();", "if (log.topic0 == CRON_TOPIC0) _onCron();", "a Cron lookalike on another chain is trusted"),
    ("no-dwell", R, "if (nowTs - w.outSince < w.minDwell) return left;", "", "acts on wicks"),
    ("budget-off-by-one", R, "if (w.requestsToday >= w.maxPerDay) {", "if (w.requestsToday > w.maxPerDay) {", "one request too many per day"),
    ("budget-never-resets", R, "            w.requestsToday = 0;\n", "", "budget never comes back"),
    ("double-request", R, "            if (nowTs - w.pendingSince < PENDING_TIMEOUT) return left;\n", "", "asks again while a request is in flight"),
    ("stuck-pending", R, "if (nowTs - w.pendingSince < PENDING_TIMEOUT) return left;", "return left;", "a lost callback blocks the position forever"),
    ("wick-not-forgotten", R, "                w.outSince = 0;\n                emit BackInRange", "                emit BackInRange", "dwell keeps counting after a return"),
    ("buffer-ignored", R, "RangeMath.isOut(tick, w.lower, w.upper, w.buffer)", "RangeMath.isOut(tick, w.lower, w.upper, 0)", "buffer ignored on Lasna"),
    ("clock-never-stops", R, "            SYSTEM.unsubscribe(block.chainid, CRON, CRON_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);\n", "", "pays for Cron for ever"),
    ("clock-while-pending", R, "if (!w.pending && w.outSince != 0", "if (w.outSince != 0", "pays for Cron while a request is in flight"),
    ("pool-never-released", R, "            SYSTEM.unsubscribe(originChainId, pool, SWAP_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);\n", "", "pays for swaps nobody needs"),
    ("parked-stays-pending", R, "        watches[id].pending = false;\n        emit RequestCleared(id, 0);", "        emit RequestCleared(id, 0);", "a parked position is not retried"),
    ("range-not-mirrored", R, "        w.lower = lower;\n        w.upper = upper;\n        w.pending = false;", "        w.pending = false;", "keeps watching the old range"),
    ("setvault-anyone", R, "        if (msg.sender != owner) revert NotOwner();\n        if (vault != address(0))", "        if (vault != address(0))", "anyone can point it at their own vault"),
    ("setvault-twice", R, "        if (vault != address(0)) revert VaultAlreadySet();\n", "", "vault can be swapped later"),
    ("withdraw-anyone", R, "        if (msg.sender != owner) revert NotOwner();\n        _pay(to, amount);", "        _pay(to, amount);", "anyone can take the lREACT"),
    ("callback-cap", R, "        if (left == 0) return 0;\n", "", "unbounded callbacks in one reaction"),

    ("any-caller", V, "        onlyServiceProvider\n        onlyCallbackSender(reactiveSender)", "        onlyCallbackSender(reactiveSender)", "anyone can trigger a re-range"),
    ("any-reactive", V, "        onlyServiceProvider\n        onlyCallbackSender(reactiveSender)", "        onlyServiceProvider", "any reactive contract can trigger a re-range"),
    ("stale-request", V, "            emit RebalanceSkipped(positionId, SKIP_IN_RANGE, tick);\n            return;", "            emit RebalanceSkipped(positionId, SKIP_IN_RANGE, tick);", "acts on an out-of-date request"),
    ("vault-budget", V, "        if (p.countToday >= p.maxPerDay) {", "        if (p.countToday > p.maxPerDay) {", "vault's own budget off by one"),
    ("vault-budget-never-resets", V, "            p.countToday = 0;\n", "", "vault's budget never comes back"),
    ("closed-position", V, "            emit RebalanceSkipped(positionId, SKIP_INACTIVE, observedTick);\n            return;", "            emit RebalanceSkipped(positionId, SKIP_INACTIVE, observedTick);", "acts on a closed position"),
    ("disarm-anyone", V, "        if (msg.sender != p.owner && !_expired(p)) revert NotOwner();\n", "", "anyone can close anyone's position"),
    ("disarm-twice", V, "        if (!p.active) revert NotActive();\n", "", "a closed position can be closed again"),
    ("disarm-to-caller", V, "npm.transferFrom(address(this), p.owner, tokenId)", "npm.transferFrom(address(this), msg.sender, tokenId)", "the sweeper gets the NFT"),
    ("expiry-never", V, "return p.expiresAt != 0 && block.timestamp >= p.expiresAt;", "return false;", "expired demos cannot be swept"),
    ("expiry-always", V, "return p.expiresAt != 0 && block.timestamp >= p.expiresAt;", "return block.timestamp >= p.expiresAt;", "positions without a lifetime count as expired"),
    ("idle-kept", V, "        if (idle0 > 0) IERC20(p.token0).safeTransfer(p.owner, idle0);\n        if (idle1 > 0) IERC20(p.token1).safeTransfer(p.owner, idle1);\n", "", "idle tokens stay in the vault"),
    ("swap-callback-open", V, "        if (pool == address(0) || msg.sender != pool) revert NotOurSwap();\n", "", "swap callback unguarded"),
    ("no-position-cap", V, "        if (activeCount >= MAX_ACTIVE) revert TooManyPositions();\n", "", "more positions than one reaction can handle"),
    ("bad-config", V, "        if (owner_ == address(0) || cfg.buffer < 0 || cfg.maxPerDay == 0) revert BadConfig();\n", "", "nonsense settings accepted"),
    ("fees-not-separated", V, "        fee0 = collected0 - principal0;\n        fee1 = collected1 - principal1;", "        fee0 = 0;\n        fee1 = 0;", "fees never reach the payout address"),
    ("principal-paid-out", V, "        fee0 = collected0 - principal0;\n        fee1 = collected1 - principal1;\n        p.fees0 += fee0;\n        p.fees1 += fee1;\n        bal0 += principal0;\n        bal1 += principal1;", "        fee0 = collected0;\n        fee1 = collected1;\n        p.fees0 += fee0;\n        p.fees1 += fee1;", "principal paid out as if it were fees"),
    ("one-swap-pass", V, "uint256 public constant MAX_SWAP_PASSES = 4;", "uint256 public constant MAX_SWAP_PASSES = 1;", "capital left idle"),
    ("swap-uncapped", V, "uint256 public constant SWAP_SQRT_LIMIT_BPS = 50;", "uint256 public constant SWAP_SQRT_LIMIT_BPS = 9_000;", "own swap may move the price freely"),
    ("idle-double-counted", V, "        p.idle0 = 0;\n        p.idle1 = 0;\n        if (tokenId == 0) return", "        if (tokenId == 0) return", "parked funds counted twice"),
    ("parked-forgotten", V, "        } catch {\n            p.idle0 = bal0;\n            p.idle1 = bal1;", "        } catch {", "funds lost when a mint fails"),

    ("sweep-unexpired", T, "                if (!expired) break; // later demos expire later still\n", "", "sweeper trips on live demos"),
    ("tryout-callback-open", T, "        if (msg.sender != address(pool)) revert NotPool();\n", "", "anyone can mint through the callback"),
    ("no-lifetime", T, "lifetime: DEMO_LIFETIME", "lifetime: 0", "abandoned demos block the slots"),
    ("nudge-unbounded", T, "        if (ticks <= 0 || ticks > MAX_NUDGE_TICKS) revert BadNudge();\n", "", "nudge of any size"),

    ("upper-inclusive", M, "tick >= upper + buffer", "tick > upper + buffer", "upper edge off by one"),
    ("lower-inclusive", M, "tick < lower - buffer", "tick <= lower - buffer", "lower edge off by one"),
    ("floor-toward-zero", M, "        if (tick < 0 && tick % spacing != 0) snapped -= spacing;\n", "", "negative ticks snap the wrong way"),
    ("no-max-clamp", M, "        if (upper > maxTick) upper = maxTick;\n", "", "range above the highest tick"),
    ("no-min-clamp", M, "        if (lower < minTick) lower = minTick;\n", "", "range below the lowest tick"),
]
# Mutants that cannot change behaviour, with the argument. Listed as EQUIVALENT, never as killed.
EQUIVALENT = {
    "clock-while-pending": "pending is only set once the dwell has elapsed, and outSince cannot change while pending, "
    "so the condition's last clause (elapsed < minDwell) is already false: the !pending test is redundant.",
}
RPC_NOISE = re.compile(r"HTTP error|error sending request|\b429\b|operation timed out|could not instantiate forked|backend: failed|connection|database error", re.I)


def forge(cwd, path):
    env = {**os.environ, "FOUNDRY_DISABLE_NIGHTLY_WARNING": "1", "NO_COLOR": "1"}
    cmd = ["forge", "test"] + (["--match-path", path] if path else [])
    p = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, timeout=900)
    return p.returncode, p.stdout + p.stderr


def verdict(cwd, path):
    for _ in range(3):
        code, out = forge(cwd, path)
        if code == 0:
            return "SURVIVED", []
        if "Compiler run failed" in out or "Compilation failed" in out:
            return "INVALID", [out[-600:]]
        lines = re.findall(r"^\[FAIL.*$", out, re.M)  # reasons may contain brackets of their own
        fails = sorted({m.group(1) for l in lines if (m := re.search(r"\] (\w+)\(", l))})
        reasons = " ".join(lines)
        real = [f for f in fails if f != "setUp"]
        if real and not RPC_NOISE.search(reasons):
            return "KILLED", real
    return "INCONCLUSIVE", fails


def main():
    mutants = list(MUTANTS)
    only = set(sys.argv[1:])
    if only:
        mutants = [m for m in mutants if m[0] in only]

    work = Path(tempfile.mkdtemp(prefix="rk-mutants-"))
    for d in ("src", "test", "script"):
        shutil.copytree(ROOT / d, work / d)
    (work / "deployments").mkdir()
    shutil.copy(ROOT / "foundry.toml", work / "foundry.toml")
    (work / "lib").symlink_to(ROOT / "lib")

    code, out = forge(work, None)
    if code != 0:
        print(out[-2000:])
        sys.exit("baseline fails: fix the suite before mutating")
    total = re.search(r"(\d+) tests passed", out)
    print(f"baseline: {total.group(1) if total else '?'} tests pass\n", flush=True)

    results = []
    for name, file, old, new, what in mutants:
        src = (ROOT / file).read_text()
        if src.count(old) != 1:
            results.append(dict(name=name, file=file, breaks=what, verdict="INVALID", killedBy=[f"pattern found {src.count(old)} times"]))
        else:
            (work / file).write_text(src.replace(old, new))
            v, by = verdict(work, SUITE[file])
            if v == "SURVIVED":  # give the whole suite a chance before calling it a survivor
                v, by = verdict(work, None)
            if v == "SURVIVED" and name in EQUIVALENT:
                v, by = "EQUIVALENT", [EQUIVALENT[name]]
            (work / file).write_text(src)
            results.append(dict(name=name, file=file, breaks=what, verdict=v, killedBy=by))
        r = results[-1]
        print(f"{r['verdict']:12} {name:26} {what}" + (f"   <- {', '.join(r['killedBy'][:2])}" if r["killedBy"] else ""), flush=True)

    shutil.rmtree(work)
    tally = {k: sum(r["verdict"] == k for r in results) for k in ("KILLED", "SURVIVED", "EQUIVALENT", "INCONCLUSIVE", "INVALID")}
    print("\n" + json.dumps(tally))
    if not only:
        (ROOT.parent / "mutation.json").write_text(json.dumps(dict(generatedAt=datetime.now(timezone.utc).isoformat(), tally=tally, mutants=results), indent=2) + "\n")


main()
