// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Script, console} from "forge-std/Script.sol";

import {RangekeeperReactive} from "../src/RangekeeperReactive.sol";
import {RangekeeperVault} from "../src/RangekeeperVault.sol";
import {RangekeeperTryout} from "../src/RangekeeperTryout.sol";
import {INonfungiblePositionManager as INPM} from "../src/interfaces/INonfungiblePositionManager.sol";
import {DemoPool} from "./DemoPool.sol";

/// Deployment runs in three steps, because each side needs the other's address:
///
///   1. Lasna:        forge script script/Deploy.s.sol:DeployReactive --rpc-url lasna        --broadcast --account <name>
///   2. Base Sepolia: forge script script/Deploy.s.sol:DeployBase     --rpc-url base_sepolia --broadcast --account <name>
///   3. Lasna:        forge script script/Deploy.s.sol:WireReactive   --rpc-url lasna        --broadcast --account <name>
///
/// Addresses are written to ./deployments/*.json and read by the next step, the web app and the harness.

/// Step 1: the reactive contract on Lasna, funded with lREACT.
contract DeployReactive is Script {
    uint256 constant BASE_SEPOLIA = 84532;

    function run() external {
        require(block.chainid == 5318007, "run with --rpc-url lasna");
        uint256 fund = vm.envOr("REACTIVE_FUND", uint256(2 ether)); // lREACT

        vm.startBroadcast();
        RangekeeperReactive rk = new RangekeeperReactive{value: fund}(BASE_SEPOLIA);
        vm.stopBroadcast();

        console.log("RangekeeperReactive (Lasna):", address(rk));
        string memory json = vm.serializeAddress("lasna", "reactive", address(rk));
        json = vm.serializeUint("lasna", "chainId", block.chainid);
        json = vm.serializeUint("lasna", "deployBlock", block.number);
        vm.writeJson(json, "./deployments/lasna.json");
    }
}

/// Step 2: demo market, vault and Tryout on Base Sepolia.
contract DeployBase is Script {
    INPM constant NPM = INPM(0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2);
    address constant CALLBACK_PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;

    function run() external {
        require(block.chainid == 84532, "run with --rpc-url base_sepolia");
        address reactive = vm.parseJsonAddress(vm.readFile("./deployments/lasna.json"), ".reactive");
        uint256 fund = vm.envOr("VAULT_FUND", uint256(0.002 ether)); // pays for callbacks

        vm.startBroadcast();
        address deployer = msg.sender;
        DemoPool.Deployed memory demo = DemoPool.deploy(NPM, deployer);
        RangekeeperVault vault = new RangekeeperVault{value: fund}(CALLBACK_PROXY, reactive, NPM);
        RangekeeperTryout tryout = new RangekeeperTryout(demo.pool, NPM, vault);
        vm.stopBroadcast();

        console.log("rkETH:", address(demo.rkETH));
        console.log("rkUSD:", address(demo.rkUSD));
        console.log("Pool:", address(demo.pool));
        console.log("RangekeeperVault:", address(vault));
        console.log("RangekeeperTryout:", address(tryout));

        string memory k = "base";
        vm.serializeAddress(k, "rkETH", address(demo.rkETH));
        vm.serializeAddress(k, "rkUSD", address(demo.rkUSD));
        vm.serializeAddress(k, "pool", address(demo.pool));
        vm.serializeBool(k, "ethIsToken0", demo.ethIsToken0);
        vm.serializeAddress(k, "vault", address(vault));
        vm.serializeAddress(k, "tryout", address(tryout));
        vm.serializeAddress(k, "reactive", reactive);
        vm.serializeAddress(k, "callbackProxy", CALLBACK_PROXY);
        vm.serializeAddress(k, "positionManager", address(NPM));
        vm.serializeUint(k, "deployBlock", block.number);
        string memory json = vm.serializeUint(k, "chainId", block.chainid);
        vm.writeJson(json, "./deployments/base-sepolia.json");
    }
}

/// Step 3: point the reactive contract at the vault, which subscribes it to the vault's events.
contract WireReactive is Script {
    function run() external {
        require(block.chainid == 5318007, "run with --rpc-url lasna");
        address reactive = vm.parseJsonAddress(vm.readFile("./deployments/lasna.json"), ".reactive");
        address vault = vm.parseJsonAddress(vm.readFile("./deployments/base-sepolia.json"), ".vault");

        vm.startBroadcast();
        RangekeeperReactive(payable(reactive)).setVault(vault);
        vm.stopBroadcast();

        console.log("Reactive", reactive, "now watches vault", vault);
    }
}
