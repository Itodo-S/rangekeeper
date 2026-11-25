// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";

import {RangeMath} from "./libraries/RangeMath.sol";

/// @title RangekeeperReactive
/// @notice Lives on Reactive Network. Watches Uniswap v3 pools on the origin chain and decides when a
///         position held by RangekeeperVault has been out of range long enough to re-centre.
/// @dev Everything comes from events; nothing is polled:
///        - pool `Swap` logs carry the live tick,
///        - the vault's own events (Armed / Rebalanced / RebalanceSkipped / Parked / Disarmed) keep this
///          contract's copy of each position in sync with the vault,
///        - a Cron subscription runs only while some position is waiting out its dwell time, so the
///          contract pays for a clock only when it needs one.
///      `react()` never reverts on unexpected input (reverts are still billed); it just ignores it.
contract RangekeeperReactive is AbstractReactive {
    // ---------------------------------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------------------------------

    /// @notice topic0 of Uniswap v3 `Swap(address,address,int256,int256,uint160,uint128,int24)`.
    uint256 public constant SWAP_TOPIC0 = 0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67;

    /// @notice Reactive Network's Cron emitter and its ~10-second topic.
    address public constant CRON = 0x0000000000000000000000000000000000fffFfF;
    uint256 public constant CRON_TOPIC0 = 0x04463f7c1651e6b9774d7f85c85bb94654e3c46ca79b0c16fb16d4183307b687;

    /// @dev Vault event topics. A unit test checks each one against `IRangekeeperEvents.<Event>.selector`.
    uint256 public constant ARMED_TOPIC0 =
        uint256(keccak256("Armed(uint256,address,address,uint256,int24,int24,int24,uint32,uint8)"));
    uint256 public constant REBALANCED_TOPIC0 =
        uint256(keccak256("Rebalanced(uint256,uint256,uint256,int24,int24,int24,uint256,uint256)"));
    uint256 public constant SKIPPED_TOPIC0 = uint256(keccak256("RebalanceSkipped(uint256,uint8,int24)"));
    uint256 public constant PARKED_TOPIC0 = uint256(keccak256("Parked(uint256,uint256,uint256)"));
    uint256 public constant DISARMED_TOPIC0 = uint256(keccak256("Disarmed(uint256)"));

    /// @notice Matches RangekeeperVault.SKIP_IN_RANGE / SKIP_INACTIVE.
    uint8 internal constant SKIP_INACTIVE = 1;
    uint8 internal constant SKIP_IN_RANGE = 2;

    uint64 public constant CALLBACK_GAS_LIMIT = 2_000_000;
    uint256 public constant MAX_WATCHES = 16;
    uint256 public constant MAX_CALLBACKS_PER_REACT = 4;

    /// @notice A request with no answer from the vault after this long may be retried.
    uint64 public constant PENDING_TIMEOUT = 5 minutes;

    // ---------------------------------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------------------------------

    struct Watch {
        address pool;
        int24 lower;
        int24 upper;
        int24 buffer;
        uint32 minDwell;
        uint8 maxPerDay;
        uint8 requestsToday;
        bool pending;
        bool budgetFlagged;
        uint64 outSince; // 0 = in range
        uint64 pendingSince;
        uint64 dayStart;
    }

    address public immutable owner;
    uint256 public immutable originChainId;

    address public vault;
    bool public cronActive;

    mapping(uint256 => Watch) public watches;
    uint256[] internal _ids;
    mapping(uint256 => uint256) internal _indexPlusOne;

    mapping(address => uint256) public poolWatchCount;
    mapping(address => int24) public lastTick;
    mapping(address => bool) public hasTick;

    // ---------------------------------------------------------------------------------------------
    // Events (visible on Reactscan, so every decision leaves a trace)
    // ---------------------------------------------------------------------------------------------

    event VaultSet(address indexed vault);
    event WatchAdded(uint256 indexed positionId, address indexed pool, int24 lower, int24 upper);
    event WatchRemoved(uint256 indexed positionId);
    event PoolSubscribed(address indexed pool);
    event PoolUnsubscribed(address indexed pool);
    event OutOfRange(uint256 indexed positionId, int24 tick);
    event BackInRange(uint256 indexed positionId, int24 tick);
    event RebalanceRequested(uint256 indexed positionId, int24 tick, uint8 requestsToday);
    event RequestCleared(uint256 indexed positionId, uint8 reason);
    event RequestExpired(uint256 indexed positionId);
    event BudgetExhausted(uint256 indexed positionId);
    event RangeUpdated(uint256 indexed positionId, int24 lower, int24 upper);
    event CronStarted();
    event CronStopped();

    error NotOwner();
    error VaultAlreadySet();

    // ---------------------------------------------------------------------------------------------
    // Setup
    // ---------------------------------------------------------------------------------------------

    /// @param originChainId_ Chain the vault and pools live on (84532 for Base Sepolia).
    /// @dev Send lREACT with the deployment (`--value`) so the contract can pay for its reactions.
    constructor(uint256 originChainId_) payable {
        owner = msg.sender;
        originChainId = originChainId_;
    }

    /// @notice Point at the vault (deployed after this contract) and subscribe to its events.
    function setVault(address vault_) external {
        if (msg.sender != owner) revert NotOwner();
        if (vault != address(0)) revert VaultAlreadySet();
        vault = vault_;

        SYSTEM.subscribe(originChainId, vault_, ARMED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(originChainId, vault_, REBALANCED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(originChainId, vault_, SKIPPED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(originChainId, vault_, PARKED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(originChainId, vault_, DISARMED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);

        emit VaultSet(vault_);
    }

    /// @notice Pay any outstanding debt to the system contract from this contract's lREACT balance.
    function coverDebt() external {
        _coverDebt();
    }

    /// @notice Recover unused lREACT.
    function withdraw(address payable to, uint256 amount) external {
        if (msg.sender != owner) revert NotOwner();
        _pay(to, amount);
    }

    // ---------------------------------------------------------------------------------------------
    // Entry point
    // ---------------------------------------------------------------------------------------------

    function react(LogRecord calldata log) external onlySystem {
        if (log.contractAddress == CRON) {
            if (log.topic0 == CRON_TOPIC0 && log.chainId == block.chainid) _onCron();
            return;
        }
        if (log.chainId != originChainId) return;

        if (log.topic0 == SWAP_TOPIC0) {
            if (poolWatchCount[log.contractAddress] > 0) _onSwap(log);
            return;
        }
        if (log.contractAddress != vault || vault == address(0)) return;

        uint256 topic0 = log.topic0;
        if (topic0 == ARMED_TOPIC0) _onArmed(log);
        else if (topic0 == REBALANCED_TOPIC0) _onRebalanced(log);
        else if (topic0 == SKIPPED_TOPIC0) _onSkipped(log);
        else if (topic0 == PARKED_TOPIC0) _onParked(log);
        else if (topic0 == DISARMED_TOPIC0) _removeWatch(log.topic1);

        _syncCron();
    }

    // ---------------------------------------------------------------------------------------------
    // Handlers
    // ---------------------------------------------------------------------------------------------

    function _onSwap(LogRecord calldata log) internal {
        (,,,, int24 tick) = abi.decode(log.data, (int256, int256, uint160, uint128, int24));
        address pool = log.contractAddress;
        lastTick[pool] = tick;
        hasTick[pool] = true;

        uint256 left = MAX_CALLBACKS_PER_REACT;
        uint256 n = _ids.length;
        for (uint256 i; i < n; ++i) {
            uint256 id = _ids[i];
            Watch storage w = watches[id];
            if (w.pool == pool) left = _evaluate(id, w, tick, left);
        }
        _syncCron();
    }

    function _onCron() internal {
        uint256 left = MAX_CALLBACKS_PER_REACT;
        uint256 n = _ids.length;
        for (uint256 i; i < n; ++i) {
            uint256 id = _ids[i];
            Watch storage w = watches[id];
            if (w.outSince != 0 || w.pending) left = _evaluate(id, w, lastTick[w.pool], left);
        }
        _syncCron();
    }

    function _onArmed(LogRecord calldata log) internal {
        uint256 id = log.topic1;
        address pool = address(uint160(log.topic3));
        if (_indexPlusOne[id] != 0 || _ids.length >= MAX_WATCHES) return;

        (, int24 lower, int24 upper, int24 buffer, uint32 minDwell, uint8 maxPerDay) =
            abi.decode(log.data, (uint256, int24, int24, int24, uint32, uint8));

        Watch storage w = watches[id];
        w.pool = pool;
        w.lower = lower;
        w.upper = upper;
        w.buffer = buffer;
        w.minDwell = minDwell;
        w.maxPerDay = maxPerDay;
        w.dayStart = uint64(block.timestamp);

        _ids.push(id);
        _indexPlusOne[id] = _ids.length;

        if (poolWatchCount[pool]++ == 0) {
            SYSTEM.subscribe(originChainId, pool, SWAP_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
            emit PoolSubscribed(pool);
        }
        emit WatchAdded(id, pool, lower, upper);

        // If we already know this pool's price, the new position may be out of range right now.
        if (hasTick[pool]) _evaluate(id, w, lastTick[pool], 1);
    }

    function _onRebalanced(LogRecord calldata log) internal {
        uint256 id = log.topic1;
        if (_indexPlusOne[id] == 0) return;
        (,, int24 lower, int24 upper,,,) =
            abi.decode(log.data, (uint256, uint256, int24, int24, int24, uint256, uint256));

        Watch storage w = watches[id];
        w.lower = lower;
        w.upper = upper;
        w.pending = false;
        w.outSince = 0;
        emit RangeUpdated(id, lower, upper);
    }

    function _onSkipped(LogRecord calldata log) internal {
        uint256 id = log.topic1;
        if (_indexPlusOne[id] == 0) return;
        (uint8 reason,) = abi.decode(log.data, (uint8, int24));

        if (reason == SKIP_INACTIVE) {
            _removeWatch(id);
            return;
        }
        Watch storage w = watches[id];
        w.pending = false;
        if (reason == SKIP_IN_RANGE) w.outSince = 0;
        emit RequestCleared(id, reason);
    }

    function _onParked(LogRecord calldata log) internal {
        uint256 id = log.topic1;
        if (_indexPlusOne[id] == 0) return;
        // Still out of range with everything idle; the next swap or tick may try again (budget permitting).
        watches[id].pending = false;
        emit RequestCleared(id, 0);
    }

    // ---------------------------------------------------------------------------------------------
    // Decision logic
    // ---------------------------------------------------------------------------------------------

    /// @dev One step of a position's state machine at `tick`. Returns how many callbacks this
    ///      reaction may still request.
    function _evaluate(uint256 id, Watch storage w, int24 tick, uint256 left) internal returns (uint256) {
        uint64 nowTs = uint64(block.timestamp);

        if (w.pending) {
            if (nowTs - w.pendingSince < PENDING_TIMEOUT) return left;
            w.pending = false;
            emit RequestExpired(id);
        }

        if (!RangeMath.isOut(tick, w.lower, w.upper, w.buffer)) {
            if (w.outSince != 0) {
                w.outSince = 0;
                emit BackInRange(id, tick); // a wick that ended before the dwell: no callback, no cost on the vault
            }
            return left;
        }

        if (w.outSince == 0) {
            w.outSince = nowTs;
            emit OutOfRange(id, tick);
        }
        if (nowTs - w.outSince < w.minDwell) return left;
        if (left == 0) return 0;

        if (nowTs >= w.dayStart + 1 days) {
            w.dayStart = nowTs;
            w.requestsToday = 0;
            w.budgetFlagged = false;
        }
        if (w.requestsToday >= w.maxPerDay) {
            if (!w.budgetFlagged) {
                w.budgetFlagged = true;
                emit BudgetExhausted(id);
            }
            return left;
        }

        w.requestsToday++;
        w.pending = true;
        w.pendingSince = nowTs;

        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: originChainId,
                recipient: vault,
                gasLimit: CALLBACK_GAS_LIMIT,
                // First argument is overwritten by Reactive with this contract's address.
                payload: abi.encodeWithSignature("rebalance(address,uint256,int24)", address(0), id, tick)
            })
        );
        emit RebalanceRequested(id, tick, w.requestsToday);
        return left - 1;
    }

    /// @dev Keep the Cron subscription only while some position is waiting out its dwell time.
    ///      A pending callback doesn't need the clock: it normally answers within seconds, and if it
    ///      is ever lost, the next swap on the pool re-evaluates it after PENDING_TIMEOUT.
    function _syncCron() internal {
        bool need;
        uint64 nowTs = uint64(block.timestamp);
        uint256 n = _ids.length;
        for (uint256 i; i < n; ++i) {
            Watch storage w = watches[_ids[i]];
            if (!w.pending && w.outSince != 0 && !w.budgetFlagged && nowTs - w.outSince < w.minDwell) {
                need = true;
                break;
            }
        }

        if (need && !cronActive) {
            cronActive = true;
            SYSTEM.subscribe(block.chainid, CRON, CRON_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
            emit CronStarted();
        } else if (!need && cronActive) {
            cronActive = false;
            SYSTEM.unsubscribe(block.chainid, CRON, CRON_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
            emit CronStopped();
        }
    }

    function _removeWatch(uint256 id) internal {
        uint256 idxPlusOne = _indexPlusOne[id];
        if (idxPlusOne == 0) return;

        address pool = watches[id].pool;
        uint256 last = _ids[_ids.length - 1];
        _ids[idxPlusOne - 1] = last;
        _indexPlusOne[last] = idxPlusOne;
        _ids.pop();
        delete _indexPlusOne[id];
        delete watches[id];

        if (--poolWatchCount[pool] == 0) {
            SYSTEM.unsubscribe(originChainId, pool, SWAP_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
            emit PoolUnsubscribed(pool);
        }
        emit WatchRemoved(id);
    }

    // ---------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------

    function watchIds() external view returns (uint256[] memory) {
        return _ids;
    }
}
