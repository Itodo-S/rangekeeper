// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {TickMath} from "@uniswap/v3-core/contracts/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v3-core/contracts/libraries/FullMath.sol";
import {LiquidityAmounts} from "@uniswap/v3-periphery/contracts/libraries/LiquidityAmounts.sol";

/// @notice Pure math for re-centering a Uniswap v3 range.
library RangeMath {
    uint256 internal constant Q96 = 0x1000000000000000000000000;

    /// @notice A range of `2 * halfWidth` ticks around `tick`, aligned to `spacing`.
    /// @dev Snaps `tick` down to the spacing grid (floor, also for negative ticks), so the current
    ///      tick always sits in the bottom grid cell above the centre: lower <= tick < upper.
    function centeredRange(int24 tick, int24 spacing, int24 halfWidth)
        internal
        pure
        returns (int24 lower, int24 upper)
    {
        int24 snapped = tick / spacing * spacing;
        if (tick < 0 && tick % spacing != 0) snapped -= spacing;
        lower = snapped - halfWidth;
        upper = snapped + halfWidth;

        int24 minTick = TickMath.MIN_TICK / spacing * spacing;
        if (minTick < TickMath.MIN_TICK) minTick += spacing;
        int24 maxTick = TickMath.MAX_TICK / spacing * spacing;
        if (lower < minTick) lower = minTick;
        if (upper > maxTick) upper = maxTick;
    }

    /// @notice v3 convention: a position earns fees while lower <= tick < upper.
    /// @dev `buffer` widens the band on both sides, so a price that only grazes the edge
    ///      doesn't count as out of range.
    function isOut(int24 tick, int24 lower, int24 upper, int24 buffer) internal pure returns (bool) {
        return tick < lower - buffer || tick >= upper + buffer;
    }

    /// @notice Value of `amount0` in token1 units at `sqrtPriceX96`.
    function toToken1(uint256 amount0, uint160 sqrtPriceX96) internal pure returns (uint256) {
        return FullMath.mulDiv(FullMath.mulDiv(amount0, sqrtPriceX96, Q96), sqrtPriceX96, Q96);
    }

    /// @notice Amount of token0 worth `amount1` token1 at `sqrtPriceX96`.
    function toToken0(uint256 amount1, uint160 sqrtPriceX96) internal pure returns (uint256) {
        return FullMath.mulDiv(FullMath.mulDiv(amount1, Q96, sqrtPriceX96), Q96, sqrtPriceX96);
    }

    /// @notice Which way, and how much, to swap so balances match the token mix of [lower, upper).
    /// @dev Ignores the pool fee and price impact. Whatever doesn't fit after the swap stays idle
    ///      in the vault and joins the next mint.
    /// @return zeroForOne True to sell token0 for token1.
    /// @return amountIn Amount of the input token to sell (0 = no swap needed).
    function swapToRatio(uint160 sqrtPriceX96, int24 lower, int24 upper, uint256 bal0, uint256 bal1)
        internal
        pure
        returns (bool zeroForOne, uint256 amountIn)
    {
        uint160 sqrtA = TickMath.getSqrtRatioAtTick(lower);
        uint160 sqrtB = TickMath.getSqrtRatioAtTick(upper);
        (uint256 unit0, uint256 unit1) = LiquidityAmounts.getAmountsForLiquidity(sqrtPriceX96, sqrtA, sqrtB, 1e18);

        uint256 unitValue0 = toToken1(unit0, sqrtPriceX96);
        uint256 denom = unitValue0 + unit1;
        if (denom == 0) return (false, 0);

        uint256 total = toToken1(bal0, sqrtPriceX96) + bal1;
        uint256 want1 = FullMath.mulDiv(total, unit1, denom);

        if (bal1 > want1) {
            return (false, bal1 - want1);
        }
        return (true, toToken0(want1 - bal1, sqrtPriceX96));
    }
}
