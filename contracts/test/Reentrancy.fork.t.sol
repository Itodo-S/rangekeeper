// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IUniswapV3Factory} from "@uniswap/v3-core/contracts/interfaces/IUniswapV3Factory.sol";
import {IUniswapV3Pool} from "@uniswap/v3-core/contracts/interfaces/IUniswapV3Pool.sol";
import {TickMath} from "@uniswap/v3-core/contracts/libraries/TickMath.sol";

import {RangekeeperVault} from "../src/RangekeeperVault.sol";
import {RangekeeperTryout} from "../src/RangekeeperTryout.sol";
import {INonfungiblePositionManager as INPM} from "../src/interfaces/INonfungiblePositionManager.sol";
import {TestToken} from "../src/test-tokens/TestToken.sol";
import {DemoPool} from "../script/DemoPool.sol";

/// @notice Anyone may arm a position in any Uniswap v3 pool, so one side may be a token written by an
///         attacker. The vault holds every owner's idle tokens together: a hostile token that calls
///         back into the vault mid-re-range must not be able to draw on anyone else's.
contract HookToken is ERC20("Hook", "HOOK") {
    Attacker public immutable attacker = Attacker(msg.sender);
    bool public armed;

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setArmed(bool on) external {
        armed = on;
    }

    function _update(address from, address to, uint256 amount) internal override {
        super._update(from, to, amount);
        if (armed) {
            armed = false;
            attacker.reenter();
        }
    }
}

contract Attacker {
    INPM immutable npm;
    RangekeeperVault immutable vault;
    TestToken public immutable shared;
    HookToken public immutable hook;
    IUniswapV3Pool public pool;
    uint256 public positionId;
    bool public reentered;

    constructor(INPM npm_, RangekeeperVault vault_, TestToken shared_) {
        npm = npm_;
        vault = vault_;
        shared = shared_;
        hook = new HookToken();
    }

    /// @dev A pool HOOK/shared at price 1, deep liquidity, and an armed ±120-tick position in it.
    function setUpPool() external {
        pool = IUniswapV3Pool(
            IUniswapV3Factory(npm.factory()).createPool(address(hook), address(shared), 3000)
        );
        pool.initialize(TickMath.getSqrtRatioAtTick(0));
        hook.mint(address(this), 1e24);
        shared.mint(address(this), 1e24);
        hook.approve(address(npm), type(uint256).max);
        shared.approve(address(npm), type(uint256).max);
        _mint(-60_000, 60_000, 100_000e18);
        uint256 tokenId = _mint(-120, 120, 1_000e18);
        npm.approve(address(vault), tokenId);
        positionId = vault.arm(tokenId, RangekeeperVault.Config(120, 0, 0, 50, address(0), 0), address(this));
    }

    function _mint(int24 lower, int24 upper, uint256 amount) internal returns (uint256 tokenId) {
        (tokenId,,,) = npm.mint(
            INPM.MintParams({
                token0: pool.token0(),
                token1: pool.token1(),
                fee: 3000,
                tickLower: lower,
                tickUpper: upper,
                amount0Desired: amount,
                amount1Desired: amount,
                amount0Min: 0,
                amount1Min: 0,
                recipient: address(this),
                deadline: block.timestamp
            })
        );
    }

    /// @dev Move the price so the position ends up entirely in the shared token.
    function pushOut() external {
        bool sharedIs1 = pool.token1() == address(shared);
        pool.swap(address(this), !sharedIs1, 1e30, TickMath.getSqrtRatioAtTick(sharedIs1 ? int24(400) : int24(-400)), "");
    }

    function uniswapV3SwapCallback(int256 d0, int256 d1, bytes calldata) external {
        if (d0 > 0) TestToken(pool.token0()).mint(address(pool), uint256(d0));
        if (d1 > 0) TestToken(pool.token1()).mint(address(pool), uint256(d1));
    }

    function reenter() external {
        reentered = true;
        vault.disarm(positionId);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }
}

contract ReentrancyForkTest is Test {
    INPM constant NPM = INPM(0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2);
    address constant CALLBACK_PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;

    address reactive = makeAddr("reactive");
    address alice = makeAddr("alice");
    RangekeeperVault vault;
    RangekeeperTryout tryout;
    DemoPool.Deployed demo;
    TestToken shared;
    Attacker attacker;
    uint256 aliceId;

    function setUp() public {
        vm.createSelectFork(vm.envOr("BASE_SEPOLIA_RPC", string("https://sepolia.base.org")));
        demo = DemoPool.deploy(NPM, address(this));
        vault = new RangekeeperVault(CALLBACK_PROXY, reactive, NPM);
        tryout = new RangekeeperTryout(demo.pool, NPM, vault);
        shared = TestToken(demo.pool.token1()); // an upward move leaves Alice entirely in token1

        // Alice is the innocent owner: her position is parked, so the vault holds her tokens.
        vm.prank(alice);
        aliceId = tryout.openDemoPosition(0);
        tryout.nudge(true, 300);
        _breakMint();
        _callback(aliceId);
        vm.clearMockedCalls();
        assertGt(vault.getPosition(aliceId).idle1, 0, "Alice has tokens in the vault to steal");

        attacker = new Attacker(NPM, vault, shared);
        attacker.setUpPool();
        attacker.pushOut();
    }

    function _breakMint() internal {
        vm.mockCallRevert(address(NPM), abi.encodeWithSelector(INPM.mint.selector), "mint is down");
    }

    function _callback(uint256 id) internal {
        vm.prank(CALLBACK_PROXY);
        vault.rebalance(reactive, id, 0);
    }

    function _aliceIsWhole() internal {
        RangekeeperVault.Position memory p = vault.getPosition(aliceId);
        assertGe(shared.balanceOf(address(vault)), p.idle1, "vault still covers Alice");
        uint256 before = shared.balanceOf(alice);
        vm.prank(alice);
        vault.disarm(aliceId);
        assertEq(shared.balanceOf(alice) - before, p.idle1, "Alice got everything back");
    }

    /// @dev The attacker's own funds are parked, then HOOK re-enters disarm() during the next re-range's swap.
    function test_reenterDisarm_fromParked_cannotBePaidTwice() public {
        uint256 id = attacker.positionId();
        _breakMint();
        _callback(id);
        vm.clearMockedCalls();
        uint256 own = vault.getPosition(id).idle0 + vault.getPosition(id).idle1;
        assertGt(own, 0, "attacker is parked too");

        uint256 before = shared.balanceOf(address(attacker));
        attacker.hook().setArmed(true);
        _callback(id);

        assertTrue(attacker.reentered(), "the hook really fired inside the vault's swap");
        assertEq(shared.balanceOf(address(attacker)), before, "nothing paid out mid-re-range");
        _aliceIsWhole();
    }

    /// @dev Same, but re-entering while a live (not parked) position is being withdrawn.
    function test_reenterDisarm_whileWithdrawing_cannotBePaidTwice() public {
        uint256 before = shared.balanceOf(address(attacker));
        attacker.hook().setArmed(true);
        _callback(attacker.positionId());

        assertTrue(attacker.reentered());
        assertEq(shared.balanceOf(address(attacker)), before);
        _aliceIsWhole();
    }
}
