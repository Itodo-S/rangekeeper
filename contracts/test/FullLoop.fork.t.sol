// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test, console} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {IUniswapV3Pool} from "@uniswap/v3-core/contracts/interfaces/IUniswapV3Pool.sol";

import {RangekeeperVault} from "../src/RangekeeperVault.sol";
import {RangekeeperReactive} from "../src/RangekeeperReactive.sol";
import {RangekeeperTryout} from "../src/RangekeeperTryout.sol";
import {INonfungiblePositionManager as INPM} from "../src/interfaces/INonfungiblePositionManager.sol";
import {DemoPool} from "../script/DemoPool.sol";
import {MockSystem} from "./mocks/MockSystem.sol";

/// @notice The whole loop on one fork: the vault's and pool's real logs are fed to the reactive
///         contract, and its callback requests are delivered to the vault the way Reactive would
///         (as the callback proxy, with the sender address injected into the first argument).
contract FullLoopForkTest is Test {
    INPM constant NPM = INPM(0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2);
    address constant CALLBACK_PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 constant ORIGIN = 84532;

    RangekeeperReactive rk;
    RangekeeperVault vault;
    RangekeeperTryout tryout;
    IUniswapV3Pool pool;
    MockSystem sys;
    uint256 delivered;

    address judge = makeAddr("judge");

    function setUp() public {
        vm.createSelectFork(vm.envOr("BASE_SEPOLIA_RPC", string("https://sepolia.base.org")));
        vm.etch(SYSTEM, address(new MockSystem()).code);
        sys = MockSystem(payable(SYSTEM));

        // Same deploy order as on the real networks: reactive first, then the vault that trusts it.
        rk = new RangekeeperReactive(ORIGIN);
        DemoPool.Deployed memory demo = DemoPool.deploy(NPM, address(this));
        pool = demo.pool;
        vault = new RangekeeperVault(CALLBACK_PROXY, address(rk), NPM);
        tryout = new RangekeeperTryout(pool, NPM, vault);
        rk.setVault(address(vault));
    }

    /// @dev Relay every log the origin chain just emitted that the reactive contract subscribes to.
    function _relay(Vm.Log[] memory logs) internal {
        for (uint256 i; i < logs.length; ++i) {
            Vm.Log memory l = logs[i];
            bool fromVault = l.emitter == address(vault);
            bool fromPool = l.emitter == address(pool) && uint256(l.topics[0]) == rk.SWAP_TOPIC0();
            if (!fromVault && !fromPool) continue;

            IReactive.LogRecord memory r;
            r.chainId = ORIGIN;
            r.contractAddress = l.emitter;
            r.opCode = l.topics.length;
            r.topic0 = uint256(l.topics[0]);
            if (l.topics.length > 1) r.topic1 = uint256(l.topics[1]);
            if (l.topics.length > 2) r.topic2 = uint256(l.topics[2]);
            if (l.topics.length > 3) r.topic3 = uint256(l.topics[3]);
            r.data = l.data;
            vm.prank(SYSTEM);
            rk.react(r);
        }
    }

    /// @dev Deliver pending callback requests as Reactive's proxy would, and relay what they emit.
    function _deliverCallbacks() internal returns (uint256 gasUsed) {
        while (delivered < sys.callbackCount()) {
            MockSystem.Callback memory cb = sys.callbackAt(delivered++);
            assertEq(cb.chainId, ORIGIN);
            assertEq(cb.recipient, address(vault));

            bytes memory payload = cb.payload;
            // Reactive overwrites the first argument with the requesting contract's address.
            address sender = address(rk);
            assembly {
                mstore(add(payload, 36), sender)
            }

            vm.recordLogs();
            uint256 g = gasleft();
            vm.prank(CALLBACK_PROXY);
            (bool ok,) = address(vault).call{gas: cb.gasLimit}(payload);
            gasUsed = g - gasleft();
            assertTrue(ok, "callback succeeded");
            _relay(vm.getRecordedLogs());
        }
    }

    function test_fullLoop_judgePath() public {
        // 1. A judge opens a demo position. Armed → the reactive contract starts watching the pool.
        vm.recordLogs();
        vm.prank(judge);
        uint256 id = tryout.openDemoPosition(0);
        _relay(vm.getRecordedLogs());
        assertEq(rk.watchIds().length, 1);
        assertEq(rk.poolWatchCount(address(pool)), 1);

        RangekeeperVault.Position memory before = vault.getPosition(id);

        // 2. The judge pushes the price out of range. The Swap log reaches the reactive contract.
        vm.recordLogs();
        vm.prank(judge);
        tryout.nudge(true, 300);
        _relay(vm.getRecordedLogs());
        assertEq(sys.callbackCount(), 1, "reactive contract asked for a rebalance");

        // 3. The callback reaches the vault, which re-centres; Rebalanced flows back to Lasna.
        uint256 gasUsed = _deliverCallbacks();
        console.log("callback gas:", gasUsed);

        RangekeeperVault.Position memory afterwards = vault.getPosition(id);
        assertEq(afterwards.rebalances, 1);
        assertTrue(afterwards.tokenId != before.tokenId);

        (, int24 lo, int24 up,,,,, bool pending,, uint64 outSince,,) = rk.watches(id);
        assertEq(lo, afterwards.tickLower, "both sides agree on the new range");
        assertEq(up, afterwards.tickUpper);
        assertFalse(pending);
        assertEq(outSince, 0);
        assertFalse(rk.cronActive(), "nothing waiting, no clock running");
    }

    function test_fullLoop_backAndForth() public {
        vm.recordLogs();
        vm.prank(judge);
        uint256 id = tryout.openDemoPosition(0);
        _relay(vm.getRecordedLogs());

        bool up = true;
        for (uint256 i; i < 4; ++i) {
            vm.recordLogs();
            vm.prank(judge);
            tryout.nudge(up, 300);
            _relay(vm.getRecordedLogs());
            _deliverCallbacks();
            up = !up;
        }
        assertEq(vault.getPosition(id).rebalances, 4);
        assertEq(sys.callbackCount(), 4, "exactly one callback per move, none wasted");
    }

    function test_fullLoop_dwellAbsorbsWick() public {
        vm.recordLogs();
        vm.prank(judge);
        uint256 id = tryout.openDemoPosition(60);
        _relay(vm.getRecordedLogs());

        // Out, then straight back in before 60 s pass: no callback at all.
        vm.recordLogs();
        vm.prank(judge);
        tryout.nudge(true, 300);
        _relay(vm.getRecordedLogs());
        assertTrue(rk.cronActive());

        vm.warp(block.timestamp + 20);
        vm.recordLogs();
        vm.prank(judge);
        tryout.nudge(false, 300);
        _relay(vm.getRecordedLogs());

        assertEq(sys.callbackCount(), 0);
        assertFalse(rk.cronActive());
        assertEq(vault.getPosition(id).rebalances, 0);
    }

    function test_fullLoop_disarmStopsWatching() public {
        vm.recordLogs();
        vm.prank(judge);
        uint256 id = tryout.openDemoPosition(0);
        _relay(vm.getRecordedLogs());

        vm.recordLogs();
        vm.prank(judge);
        vault.disarm(id);
        _relay(vm.getRecordedLogs());
        assertEq(rk.watchIds().length, 0);
        assertEq(rk.poolWatchCount(address(pool)), 0);

        vm.recordLogs();
        vm.prank(judge);
        tryout.nudge(true, 300);
        _relay(vm.getRecordedLogs());
        assertEq(sys.callbackCount(), 0);
    }
}
