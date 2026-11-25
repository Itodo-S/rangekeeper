// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";

/// @notice Stand-in for Reactive's system contract at 0x8888…8888 in unit tests.
///         Records subscriptions and callback requests instead of acting on them.
contract MockSystem {
    struct Callback {
        uint256 chainId;
        address recipient;
        uint64 gasLimit;
        bytes payload;
    }

    mapping(bytes32 => bool) public active;
    uint256 public subscribeCalls;
    uint256 public unsubscribeCalls;
    Callback[] internal _callbacks;

    function _key(address who, uint256 chainId, address c, uint256 t0, uint256 t1, uint256 t2, uint256 t3)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(who, chainId, c, t0, t1, t2, t3));
    }

    function subscribe(uint256 chainId, address c, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        active[_key(msg.sender, chainId, c, t0, t1, t2, t3)] = true;
        subscribeCalls++;
    }

    function unsubscribe(uint256 chainId, address c, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        active[_key(msg.sender, chainId, c, t0, t1, t2, t3)] = false;
        unsubscribeCalls++;
    }

    function isSubscribed(address who, uint256 chainId, address c, uint256 t0, uint256 t1, uint256 t2, uint256 t3)
        external
        view
        returns (bool)
    {
        return active[_key(who, chainId, c, t0, t1, t2, t3)];
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        _callbacks.push(Callback(c.chainId, c.recipient, c.gasLimit, c.payload));
    }

    function callbackCount() external view returns (uint256) {
        return _callbacks.length;
    }

    function callbackAt(uint256 i) external view returns (Callback memory) {
        return _callbacks[i];
    }

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    receive() external payable {}
}
