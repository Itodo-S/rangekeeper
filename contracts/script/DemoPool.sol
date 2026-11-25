// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {IUniswapV3Pool} from "@uniswap/v3-core/contracts/interfaces/IUniswapV3Pool.sol";
import {IUniswapV3Factory} from "@uniswap/v3-core/contracts/interfaces/IUniswapV3Factory.sol";
import {TickMath} from "@uniswap/v3-core/contracts/libraries/TickMath.sol";

import {INonfungiblePositionManager as INPM} from "../src/interfaces/INonfungiblePositionManager.sol";
import {TestToken} from "../src/test-tokens/TestToken.sol";

/// @notice Creates the demo market: two test tokens, a 0.3% v3 pool priced at ~3,000 rkUSD per rkETH,
///         and deep full-range liquidity, so our own rebalancing swaps barely move the price.
/// @dev Shared by the fork tests and the deploy script. `payer` mints, approves and pays for the seed.
library DemoPool {
    uint24 internal constant FEE = 3000;
    int24 internal constant FULL_LOWER = -887220;
    int24 internal constant FULL_UPPER = 887220;
    /// @dev log_1.0001(3000) ≈ 80067
    int24 internal constant TICK_3000 = 80067;

    uint256 internal constant SEED_ETH = 1_000e18;
    uint256 internal constant SEED_USD = 3_000_000e18;

    struct Deployed {
        TestToken rkETH;
        TestToken rkUSD;
        IUniswapV3Pool pool;
        bool ethIsToken0;
    }

    function deploy(INPM npm, address payer) internal returns (Deployed memory d) {
        IUniswapV3Factory factory = IUniswapV3Factory(npm.factory());
        d.rkETH = new TestToken("Rangekeeper Test ETH", "rkETH");
        d.rkUSD = new TestToken("Rangekeeper Test USD", "rkUSD");
        d.ethIsToken0 = address(d.rkETH) < address(d.rkUSD);

        (address t0, address t1) =
            d.ethIsToken0 ? (address(d.rkETH), address(d.rkUSD)) : (address(d.rkUSD), address(d.rkETH));
        d.pool = IUniswapV3Pool(factory.createPool(t0, t1, FEE));
        d.pool.initialize(TickMath.getSqrtRatioAtTick(d.ethIsToken0 ? TICK_3000 : -TICK_3000));

        d.rkETH.mint(payer, SEED_ETH);
        d.rkUSD.mint(payer, SEED_USD);
        d.rkETH.approve(address(npm), type(uint256).max);
        d.rkUSD.approve(address(npm), type(uint256).max);

        npm.mint(
            INPM.MintParams({
                token0: t0,
                token1: t1,
                fee: FEE,
                tickLower: FULL_LOWER,
                tickUpper: FULL_UPPER,
                amount0Desired: d.ethIsToken0 ? SEED_ETH : SEED_USD,
                amount1Desired: d.ethIsToken0 ? SEED_USD : SEED_ETH,
                amount0Min: 0,
                amount1Min: 0,
                recipient: payer,
                // In a broadcast script this timestamp is baked into calldata before the tx is mined,
                // so give it slack (an on-chain caller would just use block.timestamp).
                deadline: block.timestamp + 1 hours
            })
        );
    }
}
