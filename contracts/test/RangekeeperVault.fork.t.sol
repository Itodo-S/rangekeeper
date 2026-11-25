// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test, console} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {AbstractPayer} from "@reactive/src/base/AbstractPayer.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {IUniswapV3Pool} from "@uniswap/v3-core/contracts/interfaces/IUniswapV3Pool.sol";

import {RangekeeperVault} from "../src/RangekeeperVault.sol";
import {RangekeeperTryout} from "../src/RangekeeperTryout.sol";
import {IRangekeeperEvents} from "../src/interfaces/IRangekeeperEvents.sol";
import {INonfungiblePositionManager as INPM} from "../src/interfaces/INonfungiblePositionManager.sol";
import {TestToken} from "../src/test-tokens/TestToken.sol";
import {DemoPool} from "../script/DemoPool.sol";
import {RangeMath} from "../src/libraries/RangeMath.sol";

/// @notice Runs against real Uniswap v3 on a Base Sepolia fork.
///         Set BASE_SEPOLIA_RPC to use your own endpoint (defaults to the public one).
contract RangekeeperVaultForkTest is Test, IRangekeeperEvents {
    INPM constant NPM = INPM(0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2);
    address constant CALLBACK_PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;

    address reactive = makeAddr("reactive");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    RangekeeperVault vault;
    RangekeeperTryout tryout;
    DemoPool.Deployed demo;
    IUniswapV3Pool pool;
    int24 spacing;

    function setUp() public {
        vm.createSelectFork(vm.envOr("BASE_SEPOLIA_RPC", string("https://sepolia.base.org")));
        demo = DemoPool.deploy(NPM, address(this));
        pool = demo.pool;
        spacing = pool.tickSpacing();

        vault = new RangekeeperVault(CALLBACK_PROXY, reactive, NPM);
        tryout = new RangekeeperTryout(pool, NPM, vault);
    }

    // ---------------------------------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------------------------------

    function _tick() internal view returns (int24 t) {
        (, t,,,,,) = pool.slot0();
    }

    function _open(address who) internal returns (uint256 id) {
        vm.prank(who);
        id = tryout.openDemoPosition(0);
    }

    function _callback(uint256 id) internal {
        int24 t = _tick(); // read before prank: prank applies to the very next call
        vm.prank(CALLBACK_PROXY);
        vault.rebalance(reactive, id, t);
    }

    function _assertCentered(uint256 id) internal view {
        RangekeeperVault.Position memory p = vault.getPosition(id);
        int24 t = _tick();
        assertTrue(p.tickLower <= t && t < p.tickUpper, "current tick inside new range");
        assertEq(p.tickLower % spacing, 0, "lower aligned");
        assertEq(p.tickUpper % spacing, 0, "upper aligned");
        assertEq(p.tickUpper - p.tickLower, 2 * p.halfWidth, "width kept");
    }

    // ---------------------------------------------------------------------------------------------
    // Arming
    // ---------------------------------------------------------------------------------------------

    function test_openDemoPosition_armsInVault() public {
        int24 t = _tick();
        uint256 id = _open(alice);
        assertEq(id, 1);

        RangekeeperVault.Position memory p = vault.getPosition(id);
        assertEq(p.owner, alice);
        assertEq(p.pool, address(pool));
        assertEq(p.harvestTo, alice);
        assertTrue(p.active);
        assertEq(NPM.ownerOf(p.tokenId), address(vault));
        assertTrue(p.tickLower <= t && t < p.tickUpper);
        assertEq(vault.activeCount(), 1);
    }

    function test_arm_rejectsBadConfig() public {
        // Mint a position directly, outside the Tryout
        uint256 tokenId = _mintRaw(address(this));
        NPM.approve(address(vault), tokenId);

        vm.expectRevert(RangekeeperVault.BadConfig.selector);
        vault.arm(tokenId, RangekeeperVault.Config(61, 0, 0, 5, address(0), 0), address(this)); // not a spacing multiple

        vm.expectRevert(RangekeeperVault.BadConfig.selector);
        vault.arm(tokenId, RangekeeperVault.Config(120, 0, 0, 0, address(0), 0), address(this)); // zero budget

        vm.expectRevert(RangekeeperVault.BadConfig.selector);
        vault.arm(tokenId, RangekeeperVault.Config(120, -1, 0, 5, address(0), 0), address(this)); // negative buffer
    }

    function test_arm_cannotTakeSomeoneElsesNft() public {
        uint256 tokenId = _mintRaw(bob);
        vm.prank(bob);
        NPM.approve(address(vault), tokenId);

        vm.prank(alice);
        vm.expectRevert();
        vault.arm(tokenId, RangekeeperVault.Config(120, 0, 0, 5, address(0), 0), alice);
    }

    // ---------------------------------------------------------------------------------------------
    // Rebalancing
    // ---------------------------------------------------------------------------------------------

    function test_rebalance_upMove_recentersAndHarvests() public {
        uint256 id = _open(alice);
        uint256 oldTokenId = vault.getPosition(id).tokenId;

        vm.prank(bob);
        tryout.nudge(true, 300);

        uint256 a0 = TestToken(pool.token0()).balanceOf(alice);
        uint256 a1 = TestToken(pool.token1()).balanceOf(alice);

        uint256 g = gasleft();
        _callback(id);
        uint256 used = g - gasleft();
        console.log("rebalance gas (up move):", used);
        assertLt(used, 1_500_000, "fits comfortably in the 2M callback gas limit");

        RangekeeperVault.Position memory p = vault.getPosition(id);
        assertTrue(p.tokenId != oldTokenId, "new NFT");
        assertEq(NPM.ownerOf(p.tokenId), address(vault));
        assertEq(p.rebalances, 1);
        _assertCentered(id);

        // The nudge crossed the old range, so it earned fees, which went to alice.
        uint256 b0 = TestToken(pool.token0()).balanceOf(alice);
        uint256 b1 = TestToken(pool.token1()).balanceOf(alice);
        assertTrue(b0 > a0 || b1 > a1, "fees harvested to alice");
        assertTrue(p.fees0 > 0 || p.fees1 > 0);

        // The two-pass swap leaves little capital idle (the demo position is worth ~6,000 rkUSD).
        uint256 idleUsd = _idleValueUsd(p);
        console.log("idle after rebalance (rkUSD, 18 dp):", idleUsd);
        assertLt(idleUsd, 60e18, "under 1% of the position sits idle");
    }

    function test_rebalance_idleStaysSmallOverManyMoves() public {
        uint256 id = _open(alice);
        bool up = true;
        for (uint256 i; i < 6; ++i) {
            vm.prank(bob);
            tryout.nudge(up, 350);
            _callback(id);
            up = !up;
        }
        assertLt(_idleValueUsd(vault.getPosition(id)), 60e18);
    }

    // ---------------------------------------------------------------------------------------------
    // Demo expiry and self-cleaning
    // ---------------------------------------------------------------------------------------------

    function test_expiry_anyoneCanDisarmAfterLifetime() public {
        uint256 id = _open(alice);
        uint256 tokenId = vault.getPosition(id).tokenId;

        vm.prank(bob);
        vm.expectRevert(RangekeeperVault.NotOwner.selector);
        vault.disarm(id);

        vm.warp(block.timestamp + tryout.DEMO_LIFETIME());
        vm.prank(bob);
        vault.disarm(id);
        assertEq(NPM.ownerOf(tokenId), alice, "assets go to the owner, not the caller");
    }

    function test_noLifetime_neverExpires() public {
        uint256 tokenId = _mintRaw(address(this));
        NPM.approve(address(vault), tokenId);
        uint256 id = vault.arm(tokenId, RangekeeperVault.Config(120, 0, 0, 5, address(0), 0), address(this));
        vm.warp(block.timestamp + 365 days);
        vm.prank(bob);
        vm.expectRevert(RangekeeperVault.NotOwner.selector);
        vault.disarm(id);
    }

    function test_sweep_freesSlotsForNewVisitors() public {
        uint256 cap = vault.MAX_ACTIVE();
        for (uint256 i; i < cap; ++i) {
            _open(alice);
        }
        vm.warp(block.timestamp + tryout.DEMO_LIFETIME());

        // The vault is full of abandoned demos, yet a new visitor still gets in.
        uint256 id = _open(bob);
        assertEq(vault.getPosition(id).owner, bob);
        assertEq(vault.activeCount(), cap - tryout.SWEEP_PER_OPEN() + 1);
        assertEq(tryout.sweepCursor(), tryout.SWEEP_PER_OPEN());
    }

    function test_sweep_stopsAtFirstUnexpired() public {
        _open(alice);
        _open(alice);
        vm.warp(block.timestamp + 30 minutes);
        uint256 fresh = _open(bob);
        vm.warp(block.timestamp + 31 minutes);

        assertEq(tryout.sweep(10), 2);
        assertEq(tryout.sweepCursor(), 2);
        assertTrue(vault.getPosition(fresh).active, "the unexpired demo is left alone");
    }

    function test_sweep_skipsDemosTheirOwnersClosed() public {
        uint256 id = _open(alice);
        vm.prank(alice);
        vault.disarm(id);
        vm.warp(block.timestamp + 2 hours);
        assertEq(tryout.sweep(10), 0);
        assertEq(tryout.sweepCursor(), 1);
    }

    function _idleValueUsd(RangekeeperVault.Position memory p) internal view returns (uint256) {
        (uint160 sqrtP,,,,,,) = pool.slot0();
        return demo.ethIsToken0
            ? RangeMath.toToken1(p.idle0, sqrtP) + p.idle1
            : p.idle0 + RangeMath.toToken0(p.idle1, sqrtP);
    }

    function test_rebalance_downMove_recenters() public {
        uint256 id = _open(alice);
        vm.prank(bob);
        tryout.nudge(false, 400);
        _callback(id);
        _assertCentered(id);
    }

    function test_rebalance_emitsRebalanced() public {
        uint256 id = _open(alice);
        vm.prank(bob);
        tryout.nudge(true, 300);

        vm.recordLogs();
        _callback(id);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(vault) && logs[i].topics[0] == Rebalanced.selector) {
                found = true;
                assertEq(uint256(logs[i].topics[1]), id);
            }
        }
        assertTrue(found);
    }

    function test_rebalance_repeatedMoves_keepWorking() public {
        uint256 id = _open(alice);
        bool up = true;
        for (uint256 i; i < 5; ++i) {
            vm.prank(bob);
            tryout.nudge(up, 250);
            _callback(id);
            _assertCentered(id);
            up = !up;
        }
        assertEq(vault.getPosition(id).rebalances, 5);
    }

    function test_rebalance_compoundsWhenNoHarvestAddress() public {
        uint256 tokenId = _mintRaw(address(this));
        NPM.approve(address(vault), tokenId);
        uint256 id = vault.arm(tokenId, RangekeeperVault.Config(120, 0, 0, 5, address(0), 0), address(this));

        uint256 before0 = TestToken(pool.token0()).balanceOf(address(this));
        uint256 before1 = TestToken(pool.token1()).balanceOf(address(this));
        vm.prank(bob);
        tryout.nudge(true, 300);
        _callback(id);

        assertEq(TestToken(pool.token0()).balanceOf(address(this)), before0, "nothing paid out");
        assertEq(TestToken(pool.token1()).balanceOf(address(this)), before1, "nothing paid out");
        _assertCentered(id);
    }

    // ---------------------------------------------------------------------------------------------
    // Refusals
    // ---------------------------------------------------------------------------------------------

    function test_refuse_inRange() public {
        uint256 id = _open(alice);
        uint256 tokenId = vault.getPosition(id).tokenId;

        vm.expectEmit(true, false, false, true, address(vault));
        emit RebalanceSkipped(id, vault.SKIP_IN_RANGE(), _tick());
        _callback(id);
        assertEq(vault.getPosition(id).tokenId, tokenId, "untouched");
    }

    function test_refuse_notProxy() public {
        uint256 id = _open(alice);
        vm.prank(bob);
        tryout.nudge(true, 300);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, bob, CALLBACK_PROXY));
        vault.rebalance(reactive, id, 0);
    }

    function test_refuse_wrongReactiveSender() public {
        uint256 id = _open(alice);
        vm.prank(bob);
        tryout.nudge(true, 300);

        vm.prank(CALLBACK_PROXY);
        vm.expectRevert(abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, bob, reactive));
        vault.rebalance(bob, id, 0);
    }

    function test_refuse_overBudget() public {
        uint256 tokenId = _mintRaw(address(this));
        NPM.approve(address(vault), tokenId);
        uint256 id = vault.arm(tokenId, RangekeeperVault.Config(120, 0, 0, 1, address(this), 0), address(this));

        vm.prank(bob);
        tryout.nudge(true, 300);
        _callback(id);
        assertEq(vault.getPosition(id).rebalances, 1);

        vm.prank(bob);
        tryout.nudge(true, 300);
        vm.expectEmit(true, false, false, false, address(vault));
        emit RebalanceSkipped(id, vault.SKIP_BUDGET(), 0);
        _callback(id);
        assertEq(vault.getPosition(id).rebalances, 1);

        vm.warp(block.timestamp + 1 days);
        _callback(id);
        assertEq(vault.getPosition(id).rebalances, 2, "budget resets after a day");
    }

    function test_refuse_afterDisarm() public {
        uint256 id = _open(alice);
        vm.prank(alice);
        vault.disarm(id);

        vm.expectEmit(true, false, false, false, address(vault));
        emit RebalanceSkipped(id, vault.SKIP_INACTIVE(), 0);
        _callback(id);
    }

    /// @dev Out of range, so a missing early return would go on to touch the closed position.
    function test_refuse_afterDisarm_doesNothingElse() public {
        uint256 id = _open(alice);
        vm.prank(alice);
        vault.disarm(id);
        vm.prank(bob);
        tryout.nudge(true, 300);

        vm.recordLogs();
        _callback(id);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1, "one skip event and nothing more");
        assertEq(logs[0].topics[0], IRangekeeperEvents.RebalanceSkipped.selector);
    }

    function test_disarm_onlyOnce() public {
        uint256 id = _open(alice);
        _open(bob);
        vm.startPrank(alice);
        vault.disarm(id);
        vm.expectRevert(RangekeeperVault.NotActive.selector);
        vault.disarm(id);
        vm.stopPrank();
        assertEq(vault.activeCount(), 1, "bob's slot is still counted");
    }

    // ---------------------------------------------------------------------------------------------
    // Parking: a failed mint must never lose or lock the owner's funds
    // ---------------------------------------------------------------------------------------------

    /// @dev Push the position out of range and make the re-mint fail.
    function _park(address who) internal returns (uint256 id) {
        id = _open(who);
        vm.prank(bob);
        tryout.nudge(true, 300);
        vm.mockCallRevert(address(NPM), abi.encodeWithSelector(INPM.mint.selector), "mint is down");
        vm.recordLogs();
        _callback(id);
        bool parked;
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(vault) && logs[i].topics[0] == IRangekeeperEvents.Parked.selector) parked = true;
        }
        assertTrue(parked, "Parked emitted");
    }

    function test_parked_everythingIsAccountedForAndReturned() public {
        uint256 id = _park(alice);

        RangekeeperVault.Position memory p = vault.getPosition(id);
        assertEq(p.tokenId, 0);
        assertGt(p.idle0 + p.idle1, 0, "funds recorded as idle");
        assertEq(TestToken(pool.token0()).balanceOf(address(vault)), p.idle0, "token0 books match");
        assertEq(TestToken(pool.token1()).balanceOf(address(vault)), p.idle1, "token1 books match");

        // Minting still broken: the owner can leave anyway, with everything.
        uint256 a0 = TestToken(pool.token0()).balanceOf(alice);
        uint256 a1 = TestToken(pool.token1()).balanceOf(alice);
        vm.prank(alice);
        vault.disarm(id);
        assertEq(TestToken(pool.token0()).balanceOf(alice), a0 + p.idle0);
        assertEq(TestToken(pool.token1()).balanceOf(alice), a1 + p.idle1);
        assertEq(TestToken(pool.token0()).balanceOf(address(vault)), 0);
        assertEq(TestToken(pool.token1()).balanceOf(address(vault)), 0);
    }

    function test_parked_nextCallbackPutsItBackToWork() public {
        uint256 id = _park(alice);
        vm.clearMockedCalls();
        _callback(id);

        RangekeeperVault.Position memory p = vault.getPosition(id);
        assertEq(NPM.ownerOf(p.tokenId), address(vault), "minted from the parked funds");
        _assertCentered(id);
        assertLt(_idleValueUsd(p), 60e18);
    }

    function test_parked_oneOwnersFundsNeverPayAnother() public {
        uint256 a = _park(alice);
        vm.clearMockedCalls();
        uint256 b = _open(bob);
        RangekeeperVault.Position memory pa = vault.getPosition(a);

        vm.prank(bob);
        tryout.nudge(true, 300);
        _callback(b);
        vm.prank(bob);
        vault.disarm(b);

        // Bob re-ranged and left; what is in the vault is Alice's, to the wei.
        assertEq(TestToken(pool.token0()).balanceOf(address(vault)), pa.idle0);
        assertEq(TestToken(pool.token1()).balanceOf(address(vault)), pa.idle1);
        uint256 a0 = TestToken(pool.token0()).balanceOf(alice);
        uint256 a1 = TestToken(pool.token1()).balanceOf(alice);
        vm.prank(alice);
        vault.disarm(a);
        assertEq(TestToken(pool.token0()).balanceOf(alice), a0 + pa.idle0);
        assertEq(TestToken(pool.token1()).balanceOf(alice), a1 + pa.idle1);
    }

    // ---------------------------------------------------------------------------------------------
    // The vault's own swap
    // ---------------------------------------------------------------------------------------------

    /// @dev A position far too big for the pool: its rebalancing swap must stop at the cap
    ///      (0.5% of sqrt price, just under 100 ticks, per pass) instead of crashing the price.
    function test_ownSwap_isCapped() public {
        uint256 tokenId = _mintBig(address(this));
        NPM.approve(address(vault), tokenId);
        uint256 id = vault.arm(tokenId, RangekeeperVault.Config(120, 0, 0, 5, address(0), 0), address(this));
        vm.prank(bob);
        tryout.nudge(true, 400);

        int24 start = _tick();
        _callback(id);
        int24 moved = _tick() > start ? _tick() - start : start - _tick();
        console.log("ticks moved by the vault's own swaps:", uint256(uint24(moved)));
        assertGt(moved, 90, "the position really is big enough to hit the cap");
        assertLe(moved, int24(int256(100 * vault.MAX_SWAP_PASSES())), "capped per pass");
        _assertCentered(id);
    }

    // ---------------------------------------------------------------------------------------------
    // Tryout guards
    // ---------------------------------------------------------------------------------------------

    function test_tryout_swapCallback_onlyPool() public {
        vm.prank(alice);
        vm.expectRevert(RangekeeperTryout.NotPool.selector);
        tryout.uniswapV3SwapCallback(1e18, 0, "");
    }

    function test_nudge_bounds() public {
        int24 max = tryout.MAX_NUDGE_TICKS();
        vm.expectRevert(RangekeeperTryout.BadNudge.selector);
        tryout.nudge(true, 0);
        vm.expectRevert(RangekeeperTryout.BadNudge.selector);
        tryout.nudge(true, -5);
        vm.expectRevert(RangekeeperTryout.BadNudge.selector);
        tryout.nudge(false, max + 1);
        tryout.nudge(false, max);
    }

    function test_swapCallback_onlyDuringOwnSwap() public {
        vm.prank(address(pool));
        vm.expectRevert(RangekeeperVault.NotOurSwap.selector);
        vault.uniswapV3SwapCallback(1e18, 0, "");
    }

    // ---------------------------------------------------------------------------------------------
    // Disarm
    // ---------------------------------------------------------------------------------------------

    function test_disarm_returnsNftAndIdle() public {
        uint256 id = _open(alice);
        vm.prank(bob);
        tryout.nudge(true, 300);
        _callback(id);

        RangekeeperVault.Position memory p = vault.getPosition(id);
        uint256 a0 = TestToken(pool.token0()).balanceOf(alice);
        uint256 a1 = TestToken(pool.token1()).balanceOf(alice);

        vm.prank(alice);
        vault.disarm(id);

        assertEq(NPM.ownerOf(p.tokenId), alice);
        assertEq(TestToken(pool.token0()).balanceOf(alice), a0 + p.idle0);
        assertEq(TestToken(pool.token1()).balanceOf(alice), a1 + p.idle1);
        assertEq(vault.activeCount(), 0);
        assertFalse(vault.getPosition(id).active);
    }

    function test_disarm_onlyOwner() public {
        uint256 id = _open(alice);
        vm.prank(bob);
        vm.expectRevert(RangekeeperVault.NotOwner.selector);
        vault.disarm(id);
    }

    function test_maxActivePositions() public {
        for (uint256 i; i < vault.MAX_ACTIVE(); ++i) {
            _open(alice);
        }
        vm.prank(alice);
        vm.expectRevert(RangekeeperVault.TooManyPositions.selector);
        tryout.openDemoPosition(0);
    }

    // ---------------------------------------------------------------------------------------------

    /// @dev A ±120-tick position around the current price, minted straight to `to`.
    function _mintRaw(address to) internal returns (uint256 tokenId) {
        int24 t = _tick();
        int24 c = t / spacing * spacing;
        demo.rkETH.mint(address(this), 10e18);
        demo.rkUSD.mint(address(this), 30_000e18);
        (tokenId,,,) = NPM.mint(
            INPM.MintParams({
                token0: pool.token0(),
                token1: pool.token1(),
                fee: pool.fee(),
                tickLower: c - 120,
                tickUpper: c + 120,
                amount0Desired: pool.token0() == address(demo.rkETH) ? 1e18 : 3_000e18,
                amount1Desired: pool.token1() == address(demo.rkETH) ? 1e18 : 3_000e18,
                amount0Min: 0,
                amount1Min: 0,
                recipient: to,
                deadline: block.timestamp
            })
        );
    }

    /// @dev Same range, 300x the demo position's liquidity.
    function _mintBig(address to) internal returns (uint256 tokenId) {
        int24 c = _tick() / spacing * spacing;
        demo.rkETH.mint(address(this), 1_000e18);
        demo.rkUSD.mint(address(this), 3_000_000e18);
        (tokenId,,,) = NPM.mint(
            INPM.MintParams({
                token0: pool.token0(),
                token1: pool.token1(),
                fee: pool.fee(),
                tickLower: c - 120,
                tickUpper: c + 120,
                amount0Desired: pool.token0() == address(demo.rkETH) ? 300e18 : 900_000e18,
                amount1Desired: pool.token1() == address(demo.rkETH) ? 300e18 : 900_000e18,
                amount0Min: 0,
                amount1Min: 0,
                recipient: to,
                deadline: block.timestamp
            })
        );
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }
}
