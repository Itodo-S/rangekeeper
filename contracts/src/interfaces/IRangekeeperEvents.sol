// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice Events the vault emits on Base Sepolia. The reactive contract on Lasna subscribes to
///         them so its view of every position mirrors the vault's, with no off-chain indexer.
/// @dev Both contracts take topic0 values from these declarations (`Event.selector`), so the
///      subscriptions can't drift from the events actually emitted.
interface IRangekeeperEvents {
    /// @notice A position NFT was deposited and is now kept in range.
    event Armed(
        uint256 indexed positionId,
        address indexed owner,
        address indexed pool,
        uint256 tokenId,
        int24 tickLower,
        int24 tickUpper,
        int24 buffer,
        uint32 minDwell,
        uint8 maxPerDay
    );

    /// @notice Liquidity moved to a new range centred on the current price.
    event Rebalanced(
        uint256 indexed positionId,
        uint256 oldTokenId,
        uint256 newTokenId,
        int24 tickLower,
        int24 tickUpper,
        int24 tick,
        uint256 fees0,
        uint256 fees1
    );

    /// @notice A rebalance callback arrived but the vault declined it. Reasons: see `RangekeeperVault.SKIP_*`.
    event RebalanceSkipped(uint256 indexed positionId, uint8 reason, int24 tick);

    /// @notice Liquidity left the pool, but minting the new range failed. Everything is idle in the vault until the next try.
    event Parked(uint256 indexed positionId, uint256 idle0, uint256 idle1);

    /// @notice Fees earned by the old range went to the owner's payout address.
    event FeesHarvested(uint256 indexed positionId, address indexed to, uint256 amount0, uint256 amount1);

    /// @notice The owner took the position back.
    event Disarmed(uint256 indexed positionId);
}
