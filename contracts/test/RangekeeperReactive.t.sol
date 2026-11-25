// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test} from "forge-std/Test.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {AbstractPayer} from "@reactive/src/base/AbstractPayer.sol";

import {RangekeeperReactive} from "../src/RangekeeperReactive.sol";
import {IRangekeeperEvents} from "../src/interfaces/IRangekeeperEvents.sol";
import {MockSystem} from "./mocks/MockSystem.sol";

contract RangekeeperReactiveTest is Test {
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 constant REACTIVE_IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;
    uint256 constant ORIGIN = 84532;

    RangekeeperReactive rk;
    MockSystem sys;
    address vault = makeAddr("vault");
    address pool = makeAddr("pool");
    address alice = makeAddr("alice");

    // Position 1: [1000, 1240) on `pool`
    int24 constant LOWER = 1000;
    int24 constant UPPER = 1240;

    function setUp() public {
        vm.etch(SYSTEM, address(new MockSystem()).code);
        sys = MockSystem(payable(SYSTEM));
        vm.warp(1_700_000_000);

        rk = new RangekeeperReactive(ORIGIN);
        rk.setVault(vault);
    }

    // ---------------------------------------------------------------------------------------------
    // Log builders
    // ---------------------------------------------------------------------------------------------

    function _log(address emitter, uint256 t0, uint256 t1, uint256 t2, uint256 t3, bytes memory data)
        internal
        pure
        returns (IReactive.LogRecord memory l)
    {
        l.chainId = ORIGIN;
        l.contractAddress = emitter;
        l.topic0 = t0;
        l.topic1 = t1;
        l.topic2 = t2;
        l.topic3 = t3;
        l.data = data;
        l.opCode = 4;
    }

    function _react(IReactive.LogRecord memory l) internal {
        vm.prank(SYSTEM);
        rk.react(l);
    }

    function _arm(uint256 id, int24 lower, int24 upper, int24 buffer, uint32 dwell, uint8 maxPerDay) internal {
        _react(
            _log(
                vault,
                rk.ARMED_TOPIC0(),
                id,
                uint256(uint160(alice)),
                uint256(uint160(pool)),
                abi.encode(uint256(77), lower, upper, buffer, dwell, maxPerDay)
            )
        );
    }

    function _swap(int24 tick) internal {
        _react(
            _log(
                pool,
                rk.SWAP_TOPIC0(),
                uint256(uint160(alice)),
                uint256(uint160(alice)),
                0,
                abi.encode(int256(1), int256(-1), uint160(1 << 96), uint128(1e18), tick)
            )
        );
    }

    function _cron() internal {
        IReactive.LogRecord memory l = _log(rk.CRON(), rk.CRON_TOPIC0(), block.number, 0, 0, "");
        l.chainId = block.chainid;
        _react(l);
    }

    function _rebalanced(uint256 id, int24 lower, int24 upper) internal {
        _react(
            _log(
                vault,
                rk.REBALANCED_TOPIC0(),
                id,
                0,
                0,
                abi.encode(uint256(77), uint256(78), lower, upper, (lower + upper) / 2, uint256(1), uint256(2))
            )
        );
    }

    function _skipped(uint256 id, uint8 reason) internal {
        _react(_log(vault, rk.SKIPPED_TOPIC0(), id, 0, 0, abi.encode(reason, int24(0))));
    }

    function _cronSubscribed() internal view returns (bool) {
        return sys.isSubscribed(
            address(rk), block.chainid, rk.CRON(), rk.CRON_TOPIC0(), REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
        );
    }

    function _poolSubscribed() internal view returns (bool) {
        return sys.isSubscribed(
            address(rk), ORIGIN, pool, rk.SWAP_TOPIC0(), REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
        );
    }

    // ---------------------------------------------------------------------------------------------
    // Wiring
    // ---------------------------------------------------------------------------------------------

    function test_topicsMatchVaultEvents() public view {
        assertEq(rk.ARMED_TOPIC0(), uint256(IRangekeeperEvents.Armed.selector));
        assertEq(rk.REBALANCED_TOPIC0(), uint256(IRangekeeperEvents.Rebalanced.selector));
        assertEq(rk.SKIPPED_TOPIC0(), uint256(IRangekeeperEvents.RebalanceSkipped.selector));
        assertEq(rk.PARKED_TOPIC0(), uint256(IRangekeeperEvents.Parked.selector));
        assertEq(rk.DISARMED_TOPIC0(), uint256(IRangekeeperEvents.Disarmed.selector));
        assertEq(
            rk.SWAP_TOPIC0(), uint256(keccak256("Swap(address,address,int256,int256,uint160,uint128,int24)"))
        );
    }

    function test_setVault_subscribesToVaultEvents() public view {
        uint256[5] memory topics =
            [rk.ARMED_TOPIC0(), rk.REBALANCED_TOPIC0(), rk.SKIPPED_TOPIC0(), rk.PARKED_TOPIC0(), rk.DISARMED_TOPIC0()];
        for (uint256 i; i < 5; ++i) {
            assertTrue(
                sys.isSubscribed(address(rk), ORIGIN, vault, topics[i], REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE)
            );
        }
    }

    function test_setVault_onlyOwnerAndOnce() public {
        vm.prank(alice);
        vm.expectRevert(RangekeeperReactive.NotOwner.selector);
        rk.setVault(alice);

        vm.expectRevert(RangekeeperReactive.VaultAlreadySet.selector);
        rk.setVault(alice);
    }

    function test_react_onlySystem() public {
        IReactive.LogRecord memory l;
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        rk.react(l);
    }

    function test_armed_addsWatchAndSubscribesPool() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        assertTrue(_poolSubscribed());
        assertEq(rk.watchIds().length, 1);
        (address p, int24 lo, int24 up,,,,,,,,,) = rk.watches(1);
        assertEq(p, pool);
        assertEq(lo, LOWER);
        assertEq(up, UPPER);
    }

    function test_ignoresLogsFromStrangers() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);

        // An Armed-shaped log from some other contract
        _react(
            _log(
                makeAddr("impostor"),
                rk.ARMED_TOPIC0(),
                2,
                0,
                uint256(uint160(pool)),
                abi.encode(uint256(1), LOWER, UPPER, int24(0), uint32(0), uint8(5))
            )
        );
        assertEq(rk.watchIds().length, 1);

        // A swap-shaped log on another chain
        IReactive.LogRecord memory l = _log(
            pool, rk.SWAP_TOPIC0(), 0, 0, 0, abi.encode(int256(1), int256(-1), uint160(1), uint128(1), int24(5000))
        );
        l.chainId = 1;
        _react(l);
        assertEq(sys.callbackCount(), 0);
    }

    function _armIn(address pool_, uint256 id) internal {
        _react(
            _log(
                vault,
                rk.ARMED_TOPIC0(),
                id,
                uint256(uint160(alice)),
                uint256(uint160(pool_)),
                abi.encode(uint256(77), LOWER, UPPER, int24(0), uint32(0), uint8(5))
            )
        );
    }

    function _swapIn(address pool_, int24 tick) internal {
        _react(
            _log(pool_, rk.SWAP_TOPIC0(), 0, 0, 0, abi.encode(int256(1), int256(-1), uint160(1 << 96), uint128(1e18), tick))
        );
    }

    // The next four were written because a mutant survived without them (test/mutation).

    function test_withdraw_onlyOwner() public {
        vm.deal(address(rk), 1 ether);

        vm.prank(alice);
        vm.expectRevert(RangekeeperReactive.NotOwner.selector);
        rk.withdraw(payable(alice), 1 ether);
        assertEq(address(rk).balance, 1 ether);

        rk.withdraw(payable(alice), 0.4 ether); // this test contract deployed it, so it is the owner
        assertEq(alice.balance, 0.4 ether);
    }

    function test_swapInUnwatchedPool_leavesNoTrace() public {
        address stranger = makeAddr("strangerPool");
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _swapIn(stranger, 5000);
        assertFalse(rk.hasTick(stranger), "price of an unwatched pool recorded");
        assertEq(sys.callbackCount(), 0);

        // ...so a position armed there later is not judged on a price nobody vouched for.
        _armIn(stranger, 2);
        assertEq(sys.callbackCount(), 0);
    }

    function test_onePoolsPrice_neverMovesAnotherPoolsPosition() public {
        address other = makeAddr("otherPool");
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _armIn(other, 2);

        _swapIn(other, 5000);
        assertEq(sys.callbackCount(), 1, "exactly the position in the pool that moved");
        (,,,,,,, bool pending1,, uint64 outSince1,,) = rk.watches(1);
        (,,,,,,, bool pending2,,,,) = rk.watches(2);
        assertFalse(pending1);
        assertEq(outSince1, 0);
        assertTrue(pending2);
    }

    function test_cronLookalikeOnAnotherChain_isIgnored() public {
        _arm(1, LOWER, UPPER, 0, 60, 5);
        _swap(5000);
        vm.warp(block.timestamp + 61);

        IReactive.LogRecord memory l = _log(rk.CRON(), rk.CRON_TOPIC0(), block.number, 0, 0, "");
        l.chainId = ORIGIN; // same address and topic, wrong chain
        _react(l);
        assertEq(sys.callbackCount(), 0);

        _cron();
        assertEq(sys.callbackCount(), 1, "the real clock still works");
    }

    // ---------------------------------------------------------------------------------------------
    // Immediate mode (minDwell = 0)
    // ---------------------------------------------------------------------------------------------

    function test_inRangeSwap_noCallback() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _swap(1100);
        _swap(1239);
        _swap(1000);
        assertEq(sys.callbackCount(), 0);
    }

    function test_outOfRange_requestsRebalance() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _swap(1240); // upper bound is exclusive

        assertEq(sys.callbackCount(), 1);
        MockSystem.Callback memory cb = sys.callbackAt(0);
        assertEq(cb.chainId, ORIGIN);
        assertEq(cb.recipient, vault);
        assertEq(cb.gasLimit, rk.CALLBACK_GAS_LIMIT());
        assertEq(cb.payload, abi.encodeWithSignature("rebalance(address,uint256,int24)", address(0), 1, int24(1240)));
    }

    function test_pending_blocksDuplicateRequests() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _swap(1300);
        _swap(1400);
        _swap(1500);
        assertEq(sys.callbackCount(), 1);
    }

    function test_rebalanced_updatesRangeAndClearsPending() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _swap(1300);
        _rebalanced(1, 1200, 1440);

        (, int24 lo, int24 up,,,,, bool pending,, uint64 outSince,,) = rk.watches(1);
        assertEq(lo, 1200);
        assertEq(up, 1440);
        assertFalse(pending);
        assertEq(outSince, 0);

        _swap(1300); // inside the new range
        assertEq(sys.callbackCount(), 1);
        _swap(1500); // out of the new range
        assertEq(sys.callbackCount(), 2);
    }

    function test_buffer_widensTheBand() public {
        _arm(1, LOWER, UPPER, 60, 0, 5);
        _swap(1290); // past upper, inside buffer
        _swap(950); // below lower, inside buffer
        assertEq(sys.callbackCount(), 0);
        _swap(1300); // upper + buffer
        assertEq(sys.callbackCount(), 1);
    }

    function test_armedWhileOut_actsOnKnownTick() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _swap(1100);
        // Second position whose range is already behind the price
        _arm(2, 500, 740, 0, 0, 5);
        assertEq(sys.callbackCount(), 1);
        assertEq(sys.callbackAt(0).payload, abi.encodeWithSignature("rebalance(address,uint256,int24)", address(0), 2, int24(1100)));
    }

    // ---------------------------------------------------------------------------------------------
    // Dwell mode, driven by an on-demand Cron
    // ---------------------------------------------------------------------------------------------

    function test_dwell_waitsThenFiresOnCron() public {
        _arm(1, LOWER, UPPER, 0, 60, 5);
        _swap(1300);
        assertEq(sys.callbackCount(), 0, "no callback before the dwell");
        assertTrue(rk.cronActive());
        assertTrue(_cronSubscribed());

        vm.warp(block.timestamp + 30);
        _cron();
        assertEq(sys.callbackCount(), 0);

        vm.warp(block.timestamp + 31);
        _cron();
        assertEq(sys.callbackCount(), 1);
    }

    function test_dwell_wickIsIgnoredAndCronStops() public {
        _arm(1, LOWER, UPPER, 0, 60, 5);
        _swap(1300);
        assertTrue(rk.cronActive());

        vm.warp(block.timestamp + 20);
        _swap(1100); // back in range before the dwell elapsed
        assertFalse(rk.cronActive(), "clock released once nothing is waiting");
        assertFalse(_cronSubscribed());

        vm.warp(block.timestamp + 100);
        _cron(); // a straggler tick changes nothing
        assertEq(sys.callbackCount(), 0);
    }

    function test_cron_offWhenNothingWaits() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _swap(1100);
        assertFalse(rk.cronActive());
        assertEq(sys.unsubscribeCalls(), 0);
    }

    function test_cron_stopsAfterRebalance() public {
        _arm(1, LOWER, UPPER, 0, 60, 5);
        _swap(1300);
        vm.warp(block.timestamp + 61);
        _cron();
        assertEq(sys.callbackCount(), 1);
        assertFalse(rk.cronActive(), "a pending callback doesn't need the clock");

        _rebalanced(1, 1260, 1380);
        assertFalse(rk.cronActive());
    }

    // ---------------------------------------------------------------------------------------------
    // Budget and timeouts
    // ---------------------------------------------------------------------------------------------

    function test_budget_capsRequestsPerDay() public {
        _arm(1, LOWER, UPPER, 0, 0, 2);
        for (uint256 i; i < 3; ++i) {
            _swap(2000);
            // vault answers but the range somehow stays behind the price
            _skipped(1, 0);
        }
        assertEq(sys.callbackCount(), 2);
        (,,,,,,,, bool flagged,,,) = rk.watches(1);
        assertTrue(flagged);

        vm.warp(block.timestamp + 1 days);
        _swap(2000);
        assertEq(sys.callbackCount(), 3, "budget resets after a day");
    }

    function test_pendingTimeout_allowsRetry() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _swap(1300);
        vm.warp(block.timestamp + 4 minutes);
        _swap(1310);
        assertEq(sys.callbackCount(), 1);

        vm.warp(block.timestamp + 2 minutes);
        _swap(1320);
        assertEq(sys.callbackCount(), 2, "retried after the timeout");
    }

    // ---------------------------------------------------------------------------------------------
    // Vault feedback
    // ---------------------------------------------------------------------------------------------

    function test_skippedInRange_resetsOutSince() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _swap(1300);
        _skipped(1, 2); // SKIP_IN_RANGE
        (,,,,,,, bool pending,, uint64 outSince,,) = rk.watches(1);
        assertFalse(pending);
        assertEq(outSince, 0);
    }

    function test_skippedInactive_removesWatch() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _skipped(1, 1); // SKIP_INACTIVE
        assertEq(rk.watchIds().length, 0);
        assertFalse(_poolSubscribed());
    }

    function test_disarmed_removesWatchAndPoolSubscription() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _arm(2, LOWER, UPPER, 0, 0, 5);
        _react(_log(vault, rk.DISARMED_TOPIC0(), 1, 0, 0, ""));
        assertEq(rk.watchIds().length, 1);
        assertTrue(_poolSubscribed(), "pool still watched for position 2");

        _react(_log(vault, rk.DISARMED_TOPIC0(), 2, 0, 0, ""));
        assertEq(rk.watchIds().length, 0);
        assertFalse(_poolSubscribed());

        _swap(5000);
        assertEq(sys.callbackCount(), 0);
    }

    function test_parked_clearsPendingSoNextSwapRetries() public {
        _arm(1, LOWER, UPPER, 0, 0, 5);
        _swap(1300);
        _react(_log(vault, rk.PARKED_TOPIC0(), 1, 0, 0, abi.encode(uint256(1), uint256(2))));
        _swap(1310);
        assertEq(sys.callbackCount(), 2);
    }

    function test_maxCallbacksPerReaction() public {
        for (uint256 id = 1; id <= 6; ++id) {
            _arm(id, LOWER, UPPER, 0, 0, 5);
        }
        _swap(2000);
        assertEq(sys.callbackCount(), rk.MAX_CALLBACKS_PER_REACT());
        _swap(2001);
        assertEq(sys.callbackCount(), 6, "the rest go on the next event");
    }

    /// @dev Reactive caps a reaction at 900k gas. Worst case: every watch on one pool goes out at once.
    function test_worstCaseSwapReaction_under900k() public {
        for (uint256 id = 1; id <= rk.MAX_WATCHES(); ++id) {
            _arm(id, LOWER, UPPER, 0, 0, 5);
        }
        IReactive.LogRecord memory l = _log(
            pool,
            rk.SWAP_TOPIC0(),
            0,
            0,
            0,
            abi.encode(int256(1), int256(-1), uint160(1 << 96), uint128(1e18), int24(5000))
        );
        vm.prank(SYSTEM);
        uint256 g = gasleft();
        rk.react(l);
        uint256 used = g - gasleft();
        emit log_named_uint("worst-case swap reaction gas", used);
        assertLt(used, 900_000);
    }

    function test_watchCapRespected() public {
        for (uint256 id = 1; id <= 20; ++id) {
            _arm(id, LOWER, UPPER, 0, 0, 5);
        }
        assertEq(rk.watchIds().length, rk.MAX_WATCHES());
    }
}
