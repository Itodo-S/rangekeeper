// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test} from "forge-std/Test.sol";
import {TickMath} from "@uniswap/v3-core/contracts/libraries/TickMath.sol";
import {RangeMath} from "../src/libraries/RangeMath.sol";

contract RangeMathTest is Test {
    function test_centeredRange_positive() public pure {
        (int24 lo, int24 up) = RangeMath.centeredRange(80067, 60, 120);
        assertEq(lo, 80040 - 120);
        assertEq(up, 80040 + 120);
    }

    function test_centeredRange_negativeFloors() public pure {
        (int24 lo, int24 up) = RangeMath.centeredRange(-80067, 60, 120);
        // floor(-80067 / 60) * 60 = -80100 (not -80040, which would put the tick below the centre cell)
        assertEq(lo, -80100 - 120);
        assertEq(up, -80100 + 120);
    }

    function test_centeredRange_exactMultiple() public pure {
        (int24 lo, int24 up) = RangeMath.centeredRange(-120, 60, 60);
        assertEq(lo, -180);
        assertEq(up, -60);
    }

    function testFuzz_centeredRange_containsTickAndAligned(int24 tick, uint8 spacingSel, uint8 halfMul) public pure {
        int24[4] memory spacings = [int24(1), 10, 60, 200];
        int24 spacing = spacings[spacingSel % 4];
        int24 half = spacing * int24(uint24(bound(halfMul, 1, 50)));
        tick = int24(bound(tick, TickMath.MIN_TICK + 20_000, TickMath.MAX_TICK - 20_000));

        (int24 lo, int24 up) = RangeMath.centeredRange(tick, spacing, half);
        assertTrue(lo <= tick && tick < up, "tick inside");
        assertEq(lo % spacing, 0);
        assertEq(up % spacing, 0);
        assertEq(up - lo, 2 * half);
    }

    function test_centeredRange_staysInsideTheTickRange() public pure {
        (int24 lower, int24 upper) = RangeMath.centeredRange(TickMath.MIN_TICK + 10, 60, 600);
        assertGe(lower, TickMath.MIN_TICK);
        assertEq(lower % 60, 0);
        assertGt(upper, lower);

        (lower, upper) = RangeMath.centeredRange(TickMath.MAX_TICK - 10, 60, 600);
        assertLe(upper, TickMath.MAX_TICK);
        assertEq(upper % 60, 0);
        assertGt(upper, lower);
    }

    function test_isOut_upperExclusive() public pure {
        assertFalse(RangeMath.isOut(1000, 1000, 1240, 0));
        assertFalse(RangeMath.isOut(1239, 1000, 1240, 0));
        assertTrue(RangeMath.isOut(1240, 1000, 1240, 0));
        assertTrue(RangeMath.isOut(999, 1000, 1240, 0));
    }

    function test_isOut_buffer() public pure {
        assertFalse(RangeMath.isOut(1299, 1000, 1240, 60));
        assertTrue(RangeMath.isOut(1300, 1000, 1240, 60));
        assertFalse(RangeMath.isOut(940, 1000, 1240, 60));
        assertTrue(RangeMath.isOut(939, 1000, 1240, 60));
    }

    function test_swapToRatio_allToken1_sellsAboutHalf() public pure {
        uint160 sqrtP = TickMath.getSqrtRatioAtTick(0); // price 1
        (bool zeroForOne, uint256 amountIn) = RangeMath.swapToRatio(sqrtP, -600, 600, 0, 100e18);
        assertFalse(zeroForOne);
        assertApproxEqRel(amountIn, 50e18, 0.01e18);
    }

    function test_swapToRatio_allToken0_sellsAboutHalf() public pure {
        uint160 sqrtP = TickMath.getSqrtRatioAtTick(0);
        (bool zeroForOne, uint256 amountIn) = RangeMath.swapToRatio(sqrtP, -600, 600, 100e18, 0);
        assertTrue(zeroForOne);
        assertApproxEqRel(amountIn, 50e18, 0.01e18);
    }

    function test_swapToRatio_alreadyBalanced_swapsLittle() public pure {
        uint160 sqrtP = TickMath.getSqrtRatioAtTick(0);
        (, uint256 amountIn) = RangeMath.swapToRatio(sqrtP, -600, 600, 50e18, 50e18);
        assertLt(amountIn, 0.01e18);
    }

    function test_swapToRatio_respectsPrice() public pure {
        // price ~3000 token1 per token0: 1 token0 + 0 token1 → sell ~half of it
        uint160 sqrtP = TickMath.getSqrtRatioAtTick(80067);
        (bool zeroForOne, uint256 amountIn) = RangeMath.swapToRatio(sqrtP, 80040 - 120, 80040 + 120, 1e18, 0);
        assertTrue(zeroForOne);
        // The tick sits 27 ticks above the range centre, so the range wants a bit more token1 than half.
        assertGt(amountIn, 0.5e18);
        assertLt(amountIn, 0.7e18);
    }
}
