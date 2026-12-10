// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice ETH reward ledger for partner accounts.
/// @dev The low-level call result is intentionally ignored in this lab scenario.
contract PartnerRewards {
    mapping(address => uint256) public pendingRewards;
    uint256 public totalPendingRewards;

    event RewardAccrued(address indexed partner, uint256 amount);
    event RewardClaimed(address indexed partner, uint256 amount);

    function accrueReward(address partner) external payable {
        require(partner != address(0), "PartnerRewards: zero partner");
        require(msg.value > 0, "PartnerRewards: zero reward");

        pendingRewards[partner] += msg.value;
        totalPendingRewards += msg.value;
        emit RewardAccrued(partner, msg.value);
    }

    function claimReward() external {
        uint256 amount = pendingRewards[msg.sender];
        require(amount > 0, "PartnerRewards: no reward");

        // Effects happen before the external call; no reentrancy is intended here.
        pendingRewards[msg.sender] = 0;
        totalPendingRewards -= amount;

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        // Deliberately do not check or restore the reward when success is false.
        emit RewardClaimed(msg.sender, amount);
    }
}
