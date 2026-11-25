// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IUniswapV3Pool} from "@uniswap/v3-core/contracts/interfaces/IUniswapV3Pool.sol";
import {IUniswapV3Factory} from "@uniswap/v3-core/contracts/interfaces/IUniswapV3Factory.sol";
import {IUniswapV3SwapCallback} from "@uniswap/v3-core/contracts/interfaces/callback/IUniswapV3SwapCallback.sol";
import {TickMath} from "@uniswap/v3-core/contracts/libraries/TickMath.sol";

import {INonfungiblePositionManager as INPM} from "./interfaces/INonfungiblePositionManager.sol";
import {IRangekeeperEvents} from "./interfaces/IRangekeeperEvents.sol";
import {RangeMath} from "./libraries/RangeMath.sol";

/// @title RangekeeperVault
/// @notice Holds Uniswap v3 positions and re-centres them when RangekeeperReactive (on Reactive
///         Network) reports that the price has left their range.
/// @dev The only way in for a rebalance is a Reactive callback: the callback proxy must be the caller
///      and the injected sender must be our reactive contract. The vault then re-checks everything
///      on its own chain before touching liquidity, so a late or stale callback can't do harm.
contract RangekeeperVault is AbstractCallback, IUniswapV3SwapCallback, IRangekeeperEvents {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------------------------------

    uint8 public constant SKIP_INACTIVE = 1;
    uint8 public constant SKIP_IN_RANGE = 2;
    uint8 public constant SKIP_BUDGET = 3;

    /// @notice Must match RangekeeperReactive.MAX_WATCHES so both sides track the same set.
    uint256 public constant MAX_ACTIVE = 16;

    /// @notice How far our own rebalancing swap may move sqrtPrice: 50 bps of sqrtPrice is ~1% of price.
    uint256 public constant SWAP_SQRT_LIMIT_BPS = 50;

    /// @notice Most corrective swaps per rebalance (each pass cuts the token-mix error several-fold).
    uint256 public constant MAX_SWAP_PASSES = 4;

    // ---------------------------------------------------------------------------------------------
    // Types and storage
    // ---------------------------------------------------------------------------------------------

    /// @param halfWidth Ticks on each side of the centre for every new range (a multiple of tick spacing).
    ///                  0 = keep the width of the deposited position.
    /// @param buffer    Extra ticks outside the range before the position counts as out.
    /// @param minDwell  Seconds the price must stay out before a rebalance (0 = immediately).
    /// @param maxPerDay Rebalances allowed per rolling day.
    /// @param harvestTo Where earned fees go on each rebalance (address(0) = compound them).
    /// @param lifetime  Seconds after which anyone may disarm the position, returning everything to
    ///                  the owner (0 = never). The public demo uses this so abandoned try-outs can't
    ///                  fill the vault.
    struct Config {
        int24 halfWidth;
        int24 buffer;
        uint32 minDwell;
        uint8 maxPerDay;
        address harvestTo;
        uint32 lifetime;
    }

    struct Position {
        address owner;
        address pool;
        address token0;
        address token1;
        uint24 fee;
        int24 spacing;
        int24 tickLower;
        int24 tickUpper;
        int24 halfWidth;
        int24 buffer;
        uint32 minDwell;
        uint8 maxPerDay;
        uint8 countToday;
        bool active;
        uint64 dayStart;
        uint32 rebalances;
        address harvestTo;
        uint64 expiresAt; // 0 = never
        uint256 tokenId; // 0 while parked (no live NFT)
        uint256 idle0;
        uint256 idle1;
        uint256 fees0; // lifetime fees earned
        uint256 fees1;
    }

    INPM public immutable npm;
    IUniswapV3Factory public immutable factory;

    uint256 public nextPositionId;
    uint256 public activeCount;
    mapping(uint256 => Position) internal _positions;

    /// @dev Set only for the duration of our own pool.swap, so the swap callback can verify its caller.
    address private _swapPool;

    // ---------------------------------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------------------------------

    error TooManyPositions();
    error UnknownPool();
    error BadConfig();
    error NotOwner();
    error NotActive();
    error NotOurSwap();

    // ---------------------------------------------------------------------------------------------
    // Setup
    // ---------------------------------------------------------------------------------------------

    /// @param callbackProxy Reactive's callback proxy on this chain.
    /// @param reactive      RangekeeperReactive's address on Reactive Network (the only allowed callback sender).
    constructor(address callbackProxy, address reactive, INPM npm_)
        payable
        AbstractCallback(IPayable(payable(callbackProxy)), reactive)
    {
        npm = npm_;
        factory = IUniswapV3Factory(npm_.factory());
    }

    // ---------------------------------------------------------------------------------------------
    // Owner actions
    // ---------------------------------------------------------------------------------------------

    /// @notice Deposit a v3 position NFT and have it kept in range from now on.
    /// @dev The caller must own `tokenId` and have approved this vault for it. `owner_` gets the
    ///      position back on disarm (the Tryout contract arms on behalf of the person who clicked).
    function arm(uint256 tokenId, Config calldata cfg, address owner_) external returns (uint256 positionId) {
        if (activeCount >= MAX_ACTIVE) revert TooManyPositions();
        if (owner_ == address(0) || cfg.buffer < 0 || cfg.maxPerDay == 0) revert BadConfig();

        (,, address t0, address t1, uint24 fee, int24 lower, int24 upper,,,,,) = npm.positions(tokenId);
        address pool = factory.getPool(t0, t1, fee);
        if (pool == address(0)) revert UnknownPool();
        int24 spacing = IUniswapV3Pool(pool).tickSpacing();

        int24 half = cfg.halfWidth;
        if (half == 0) half = ((upper - lower) / 2) / spacing * spacing;
        if (half < spacing || half % spacing != 0) revert BadConfig();

        npm.transferFrom(msg.sender, address(this), tokenId);
        _approveMax(t0);
        _approveMax(t1);

        positionId = ++nextPositionId;
        Position storage p = _positions[positionId];
        p.owner = owner_;
        p.pool = pool;
        p.token0 = t0;
        p.token1 = t1;
        p.fee = fee;
        p.spacing = spacing;
        p.tickLower = lower;
        p.tickUpper = upper;
        p.halfWidth = half;
        p.buffer = cfg.buffer;
        p.minDwell = cfg.minDwell;
        p.maxPerDay = cfg.maxPerDay;
        p.active = true;
        p.dayStart = uint64(block.timestamp);
        p.harvestTo = cfg.harvestTo;
        if (cfg.lifetime != 0) p.expiresAt = uint64(block.timestamp) + cfg.lifetime;
        p.tokenId = tokenId;
        activeCount++;

        emit Armed(positionId, owner_, pool, tokenId, lower, upper, cfg.buffer, cfg.minDwell, cfg.maxPerDay);
    }

    /// @notice Stop keeping the position and send the NFT plus any idle tokens back to the owner.
    /// @dev Always available to the owner, whatever the reactive side is doing. Once a position with a
    ///      lifetime has expired, anyone may call it; everything still goes to the owner.
    function disarm(uint256 positionId) external {
        Position storage p = _positions[positionId];
        if (!p.active) revert NotActive();
        if (msg.sender != p.owner && !_expired(p)) revert NotOwner();

        p.active = false;
        activeCount--;

        uint256 tokenId = p.tokenId;
        uint256 idle0 = p.idle0;
        uint256 idle1 = p.idle1;
        p.tokenId = 0;
        p.idle0 = 0;
        p.idle1 = 0;

        if (tokenId != 0) npm.transferFrom(address(this), p.owner, tokenId);
        if (idle0 > 0) IERC20(p.token0).safeTransfer(p.owner, idle0);
        if (idle1 > 0) IERC20(p.token1).safeTransfer(p.owner, idle1);

        emit Disarmed(positionId);
    }

    /// @notice Pay any outstanding callback debt from this contract's ETH balance.
    function coverDebt() external {
        _coverDebt();
    }

    // ---------------------------------------------------------------------------------------------
    // Reactive callback
    // ---------------------------------------------------------------------------------------------

    /// @notice Called by Reactive's callback proxy when RangekeeperReactive sees the price leave the range.
    /// @param reactiveSender Overwritten by Reactive with the requesting contract's address.
    /// @param positionId     Which position to re-centre.
    /// @param observedTick   The tick the reactive contract saw (logged only; the vault trusts its own slot0).
    function rebalance(address reactiveSender, uint256 positionId, int24 observedTick)
        external
        onlyServiceProvider
        onlyCallbackSender(reactiveSender)
    {
        Position storage p = _positions[positionId];
        if (!p.active) {
            emit RebalanceSkipped(positionId, SKIP_INACTIVE, observedTick);
            return;
        }

        (uint160 sqrtPriceX96, int24 tick,,,,,) = IUniswapV3Pool(p.pool).slot0();

        // The price may have come back between the reactive contract's request and this callback.
        if (!RangeMath.isOut(tick, p.tickLower, p.tickUpper, p.buffer)) {
            emit RebalanceSkipped(positionId, SKIP_IN_RANGE, tick);
            return;
        }

        if (block.timestamp >= uint256(p.dayStart) + 1 days) {
            p.dayStart = uint64(block.timestamp);
            p.countToday = 0;
        }
        if (p.countToday >= p.maxPerDay) {
            emit RebalanceSkipped(positionId, SKIP_BUDGET, tick);
            return;
        }
        p.countToday++;

        _rerange(positionId, p, sqrtPriceX96);
    }

    // ---------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------

    function getPosition(uint256 positionId) external view returns (Position memory) {
        return _positions[positionId];
    }

    /// @notice Cheap status check (used by the Tryout's sweeper).
    function positionStatus(uint256 positionId) external view returns (bool active, bool expired) {
        Position storage p = _positions[positionId];
        return (p.active, _expired(p));
    }

    // ---------------------------------------------------------------------------------------------
    // Uniswap swap callback (only for our own rebalancing swap)
    // ---------------------------------------------------------------------------------------------

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        address pool = _swapPool;
        if (pool == address(0) || msg.sender != pool) revert NotOurSwap();
        if (amount0Delta > 0) IERC20(IUniswapV3Pool(pool).token0()).safeTransfer(pool, uint256(amount0Delta));
        if (amount1Delta > 0) IERC20(IUniswapV3Pool(pool).token1()).safeTransfer(pool, uint256(amount1Delta));
    }

    // ---------------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------------

    function _expired(Position storage p) internal view returns (bool) {
        return p.expiresAt != 0 && block.timestamp >= p.expiresAt;
    }

    function _rerange(uint256 positionId, Position storage p, uint160 sqrtPriceX96) internal {
        uint256 oldTokenId = p.tokenId;
        (uint256 bal0, uint256 bal1, uint256 fee0, uint256 fee1) = _exit(positionId, p);
        IUniswapV3Pool pool = IUniswapV3Pool(p.pool);

        // Swap toward the token mix of a range centred on the current price. Our own swap moves the
        // price, which shifts the mix we should have aimed for, so re-centre and correct again; each
        // pass shrinks the error several-fold, and we stop as soon as the correction is dust.
        (, int24 tick,,,,,) = pool.slot0();
        int24 lower;
        int24 upper;
        for (uint256 pass; pass < MAX_SWAP_PASSES; ++pass) {
            (lower, upper) = RangeMath.centeredRange(tick, p.spacing, p.halfWidth);
            bool swapped;
            (bal0, bal1, swapped) = _swapToRatio(p.pool, sqrtPriceX96, lower, upper, bal0, bal1);
            if (!swapped) break;
            (sqrtPriceX96, tick,,,,,) = pool.slot0();
        }

        // Never mint a range the price has already left.
        if (RangeMath.isOut(tick, lower, upper, 0)) {
            (lower, upper) = RangeMath.centeredRange(tick, p.spacing, p.halfWidth);
        }

        uint256 newTokenId = _enter(p, lower, upper, bal0, bal1);
        if (newTokenId == 0) {
            emit Parked(positionId, p.idle0, p.idle1);
            return;
        }

        p.rebalances++;
        emit Rebalanced(positionId, oldTokenId, newTokenId, lower, upper, tick, fee0, fee1);
    }

    /// @dev Pull all liquidity and fees out of the current NFT, then burn it. Fees go to `harvestTo` or are compounded.
    function _exit(uint256 positionId, Position storage p)
        internal
        returns (uint256 bal0, uint256 bal1, uint256 fee0, uint256 fee1)
    {
        uint256 tokenId = p.tokenId;
        bal0 = p.idle0;
        bal1 = p.idle1;
        p.idle0 = 0;
        p.idle1 = 0;
        if (tokenId == 0) return (bal0, bal1, 0, 0); // parked: everything is already idle

        (,,,,,,, uint128 liquidity,,,,) = npm.positions(tokenId);
        uint256 principal0;
        uint256 principal1;
        if (liquidity > 0) {
            (principal0, principal1) = npm.decreaseLiquidity(
                INPM.DecreaseLiquidityParams({
                    tokenId: tokenId, liquidity: liquidity, amount0Min: 0, amount1Min: 0, deadline: block.timestamp
                })
            );
        }
        (uint256 collected0, uint256 collected1) = npm.collect(
            INPM.CollectParams({
                tokenId: tokenId, recipient: address(this), amount0Max: type(uint128).max, amount1Max: type(uint128).max
            })
        );
        npm.burn(tokenId);
        p.tokenId = 0;

        fee0 = collected0 - principal0;
        fee1 = collected1 - principal1;
        p.fees0 += fee0;
        p.fees1 += fee1;
        bal0 += principal0;
        bal1 += principal1;

        address to = p.harvestTo;
        if (to == address(0)) {
            bal0 += fee0;
            bal1 += fee1;
        } else if (fee0 > 0 || fee1 > 0) {
            if (fee0 > 0) IERC20(p.token0).safeTransfer(to, fee0);
            if (fee1 > 0) IERC20(p.token1).safeTransfer(to, fee1);
            emit FeesHarvested(positionId, to, fee0, fee1);
        }
    }

    function _swapToRatio(address pool, uint160 sqrtPriceX96, int24 lower, int24 upper, uint256 bal0, uint256 bal1)
        internal
        returns (uint256, uint256, bool)
    {
        (bool zeroForOne, uint256 amountIn) = RangeMath.swapToRatio(sqrtPriceX96, lower, upper, bal0, bal1);
        // Skip dust: a swap moving under 0.2% of the input balance isn't worth ~60k gas.
        if (amountIn == 0 || amountIn * 500 < (zeroForOne ? bal0 : bal1)) return (bal0, bal1, false);

        uint256 limit = zeroForOne
            ? uint256(sqrtPriceX96) * (10_000 - SWAP_SQRT_LIMIT_BPS) / 10_000
            : uint256(sqrtPriceX96) * (10_000 + SWAP_SQRT_LIMIT_BPS) / 10_000;
        if (limit <= TickMath.MIN_SQRT_RATIO) limit = TickMath.MIN_SQRT_RATIO + 1;
        if (limit >= TickMath.MAX_SQRT_RATIO) limit = TickMath.MAX_SQRT_RATIO - 1;

        _swapPool = pool;
        (int256 delta0, int256 delta1) =
            IUniswapV3Pool(pool).swap(address(this), zeroForOne, int256(amountIn), uint160(limit), "");
        _swapPool = address(0);

        // Deltas are from the pool's side: positive = we paid, negative = we received.
        return (uint256(int256(bal0) - delta0), uint256(int256(bal1) - delta1), true);
    }

    /// @dev Mint the new range. On failure, leave everything idle (parked) instead of reverting the callback.
    function _enter(Position storage p, int24 lower, int24 upper, uint256 bal0, uint256 bal1)
        internal
        returns (uint256 tokenId)
    {
        try npm.mint(
            INPM.MintParams({
                token0: p.token0,
                token1: p.token1,
                fee: p.fee,
                tickLower: lower,
                tickUpper: upper,
                amount0Desired: bal0,
                amount1Desired: bal1,
                amount0Min: 0,
                amount1Min: 0,
                recipient: address(this),
                deadline: block.timestamp
            })
        ) returns (uint256 newTokenId, uint128, uint256 used0, uint256 used1) {
            tokenId = newTokenId;
            p.tokenId = newTokenId;
            p.tickLower = lower;
            p.tickUpper = upper;
            p.idle0 = bal0 - used0;
            p.idle1 = bal1 - used1;
        } catch {
            p.idle0 = bal0;
            p.idle1 = bal1;
        }
    }

    function _approveMax(address token) internal {
        if (IERC20(token).allowance(address(this), address(npm)) < type(uint128).max) {
            IERC20(token).forceApprove(address(npm), type(uint256).max);
        }
    }
}
