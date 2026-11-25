#!/usr/bin/env bash
# Deploys Rangekeeper end to end: Lasna -> Base Sepolia -> Lasna.
#
# Prerequisites (one time):
#   1. A Foundry keystore holding a TESTNET-ONLY key:   cast wallet import rangekeeper --interactive
#   2. Base Sepolia ETH on that address (~0.1 ETH is plenty).
#   3. lREACT on Lasna: send testnet ETH to one of Reactive's faucet contracts (1 ETH -> 100 lREACT, max 5 ETH/tx).
#      Ethereum Sepolia:
#        cast send 0x9b9BB25f1A81078C544C829c5EB7822d747Cf434 --value 0.1ether \
#          --rpc-url https://ethereum-sepolia-rpc.publicnode.com --account rangekeeper
#      or Base Sepolia:
#        cast send 0x2afaFD298b23b62760711756088F75B7409f5967 --value 0.05ether \
#          --rpc-url https://sepolia.base.org --account rangekeeper
#
# Usage:  ./deploy.sh [account-name]        (default account name: rangekeeper)
# Optional env: BASE_SEPOLIA_RPC (default https://sepolia.base.org), REACTIVE_FUND (wei of lREACT, default 2e18),
#               VAULT_FUND (wei of ETH for callback fees, default 2e15)
set -euo pipefail
cd "$(dirname "$0")"
export FOUNDRY_DISABLE_NIGHTLY_WARNING=1
export BASE_SEPOLIA_RPC="${BASE_SEPOLIA_RPC:-https://sepolia.base.org}"

ACCOUNT="${1:-rangekeeper}"
SENDER="$(cast wallet address --account "$ACCOUNT")"
echo "Deployer: $SENDER"
echo "  Base Sepolia ETH: $(cast balance "$SENDER" --ether --rpc-url "$BASE_SEPOLIA_RPC")"
echo "  Lasna lREACT:     $(cast balance "$SENDER" --ether --rpc-url https://lasna-rpc.rnk.dev/)"
read -r -p "Continue? [y/N] " ok
[[ "$ok" == "y" || "$ok" == "Y" ]] || exit 1

echo "== 1/3 RangekeeperReactive on Lasna"
forge script script/Deploy.s.sol:DeployReactive --rpc-url lasna --broadcast --account "$ACCOUNT" --sender "$SENDER"

echo "== 2/3 Demo pool, vault and Tryout on Base Sepolia"
forge script script/Deploy.s.sol:DeployBase --rpc-url base_sepolia --broadcast --slow --account "$ACCOUNT" --sender "$SENDER"

echo "== 3/3 Wire the reactive contract to the vault"
forge script script/Deploy.s.sol:WireReactive --rpc-url lasna --broadcast --account "$ACCOUNT" --sender "$SENDER"

echo
echo "Done. Addresses:"
cat deployments/lasna.json; echo
cat deployments/base-sepolia.json; echo
