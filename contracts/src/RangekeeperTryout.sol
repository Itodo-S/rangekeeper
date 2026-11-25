// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {IUniswapV3Pool} from "@uniswap/v3-core/contracts/interfaces/IUniswapV3Pool.sol";
import {IUniswapV3SwapCallback} from "@uniswap/v3-core/contracts/interfaces/callback/IUniswapV3SwapCallback.sol";
import {TickMath} from "@uniswap/v3-core/contracts/libraries/TickMath.sol";
import {LiquidityAmounts} from "@uniswap/v3-periphery/contracts/libraries/LiquidityAmounts.sol";

import {INonfungiblePositionManager as INPM} from "./interfaces/INonfungiblePositionManager.sol";
import {RangekeeperVault} from "./RangekeeperVault.sol";
import {RangeMath} from "./libraries/RangeMath.sol";
import {TestToken} from "./test-tokens/TestToken.sol";

/// @title RangekeeperTryout
/// @notice Lets anyone with testnet gas try the full loop in two clicks:
///         1. `openDemoPosition()` opens a narrow position in the demo pool and arms it in the vault;
///         2. `nudge()` pushes the price out of that range, and Reactive takes it from there.
/// @dev Works only with the demo pool's public-mint test tokens, which have no value.
contract RangekeeperTryout is IUniswapV3SwapCallback {
    /// @notice ±2 tick-spacings around the price (±120 ticks, about ±1.2%, in a 0.3% pool).
    int24 public constant DEMO_HALF_SPACINGS = 2;
    /// @notice About 1 rkETH plus 3,000 rkUSD at a price near 3,000.
    uint128 public constant DEMO_LIQUIDITY = 9e21;
    uint8 public constant DEMO_MAX_PER_DAY = 10;
    int24 public constant MAX_NUDGE_TICKS = 2_000;
    /// @notice Demo positions expire after an hour; then anyone may disarm them (assets go to their owner).
    uint32 public constant DEMO_LIFETIME = 1 hours;
    /// @notice How many expired demos one `openDemoPosition` call may clean up.
    uint256 public constant SWEEP_PER_OPEN = 4;

    /// @notice Demo positions in the order they were opened. They expire in the same order, so a
    ///         cursor over this list is all the sweeper needs.
    uint256[] public demoIds;
    uint256 public sweepCursor;

    IUniswapV3Pool public immutable pool;
    INPM public immutable npm;
    RangekeeperVault public immutable vault;
    TestToken public immutable token0;
    TestToken public immutable token1;
    uint24 public immutable fee;
    int24 public immutable spacing;

    event DemoOpened(address indexed user, uint256 indexed positionId, uint256 tokenId, int24 lower, int24 upper);
    event Nudged(address indexed user, int24 fromTick, int24 toTick);
    event DemoSwept(uint256 indexed positionId);

    error BadNudge();
    error NotPool();

    constructor(IUniswapV3Pool pool_, INPM npm_, RangekeeperVault vault_) {
        pool = pool_;
        npm = npm_;
        vault = vault_;
        token0 = TestToken(pool_.token0());
        token1 = TestToken(pool_.token1());
        fee = pool_.fee();
        spacing = pool_.tickSpacing();
        token0.approve(address(npm_), type(uint256).max);
        token1.approve(address(npm_), type(uint256).max);
    }

    /// @notice Open a narrow demo position at the current price and hand it to the vault for you.
    /// @param minDwell Seconds the price must stay out before Rangekeeper acts (0 = immediately).
    /// @return positionId Your position's id in the vault. Earned fees go to your wallet on every rebalance.
    function openDemoPosition(uint32 minDwell) external returns (uint256 positionId) {
        sweep(SWEEP_PER_OPEN);
        (uint160 sqrtPriceX96, int24 tick,,,,,) = pool.slot0();
        int24 half = DEMO_HALF_SPACINGS * spacing;
        (int24 lower, int24 upper) = RangeMath.centeredRange(tick, spacing, half);

        (uint256 amount0, uint256 amount1) = LiquidityAmounts.getAmountsForLiquidity(
            sqrtPriceX96, TickMath.getSqrtRatioAtTick(lower), TickMath.getSqrtRatioAtTick(upper), DEMO_LIQUIDITY
        );
        amount0 += 1e9; // rounding headroom
        amount1 += 1e9;
        token0.mint(address(this), amount0);
        token1.mint(address(this), amount1);

        (uint256 tokenId,, uint256 used0, uint256 used1) = npm.mint(
            INPM.MintParams({
                token0: address(token0),
                token1: address(token1),
                fee: fee,
                tickLower: lower,
                tickUpper: upper,
                amount0Desired: amount0,
                amount1Desired: amount1,
                amount0Min: 0,
                amount1Min: 0,
                recipient: address(this),
                deadline: block.timestamp
            })
        );
        if (amount0 > used0) token0.transfer(msg.sender, amount0 - used0);
        if (amount1 > used1) token1.transfer(msg.sender, amount1 - used1);

        npm.approve(address(vault), tokenId);
        positionId = vault.arm(
            tokenId,
            RangekeeperVault.Config({
                halfWidth: half,
                buffer: 0,
                minDwell: minDwell,
                maxPerDay: DEMO_MAX_PER_DAY,
                harvestTo: msg.sender,
                lifetime: DEMO_LIFETIME
            }),
            msg.sender
        );
        demoIds.push(positionId);
        emit DemoOpened(msg.sender, positionId, tokenId, lower, upper);
    }

    /// @notice Disarm up to `max` expired demo positions (their owners get everything back), oldest first.
    /// @dev Runs automatically on every `openDemoPosition`, so the public demo keeps working even if
    ///      visitors walk away from their positions. Anyone may also call it directly.
    function sweep(uint256 max) public returns (uint256 swept) {
        uint256 cursor = sweepCursor;
        uint256 n = demoIds.length;
        while (cursor < n && swept < max) {
            uint256 id = demoIds[cursor];
            (bool active, bool expired) = vault.positionStatus(id);
            if (active) {
                if (!expired) break; // later demos expire later still
                vault.disarm(id);
                emit DemoSwept(id);
                swept++;
            }
            cursor++;
        }
        sweepCursor = cursor;
    }

    function demoCount() external view returns (uint256) {
        return demoIds.length;
    }

    /// @notice Move the demo pool's price by `ticks` (1 tick = 0.01%), up or down, with one swap.
    function nudge(bool up, int24 ticks) external {
        if (ticks <= 0 || ticks > MAX_NUDGE_TICKS) revert BadNudge();
        (, int24 fromTick,,,,,) = pool.slot0();
        int24 target = up ? fromTick + ticks : fromTick - ticks;
        if (target <= TickMath.MIN_TICK || target >= TickMath.MAX_TICK) revert BadNudge();

        // Price up = token0 gets dearer = buy token0 with token1 (oneForZero).
        pool.swap(msg.sender, !up, 1e36, TickMath.getSqrtRatioAtTick(target), "");

        (, int24 toTick,,,,,) = pool.slot0();
        emit Nudged(msg.sender, fromTick, toTick);
    }

    /// @dev Pays for nudges by minting the test tokens straight to the pool.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        if (msg.sender != address(pool)) revert NotPool();
        if (amount0Delta > 0) token0.mint(msg.sender, uint256(amount0Delta));
        if (amount1Delta > 0) token1.mint(msg.sender, uint256(amount1Delta));
    }
}
