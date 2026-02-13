// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract TruncationVault {
    uint256 public constant PRICE = 0.01 ether;
    uint256 public constant REDEEM_RATE = 0.01 ether;
    uint256 public constant MAX_PER_TX = 10;

    mapping(address => uint256) public credits;

    event Bought(address indexed user, uint256 amount, uint8 chargedAmount);
    event Redeemed(address indexed user, uint256 amount);

    function buy(uint256 amount) external payable {
        uint8 charged = uint8(amount); 
        require(charged <= MAX_PER_TX, "too many");
        uint256 cost = uint256(charged) * PRICE;
        require(msg.value == cost, "bad value");
        credits[msg.sender] += amount; // credits full amount (untruncated)
        emit Bought(msg.sender, amount, charged);
    }

    function redeem(uint256 amount) external {
        require(credits[msg.sender] >= amount, "low credits");
        credits[msg.sender] -= amount;
        uint256 payout = amount * REDEEM_RATE;
        require(address(this).balance >= payout, "empty");
        (bool ok, ) = msg.sender.call{value: payout}("");
        require(ok, "send failed");
        emit Redeemed(msg.sender, amount);
    }

    function fund() external payable {}

    receive() external payable {}
}
