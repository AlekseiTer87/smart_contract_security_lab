// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract LuckySix {
    uint256 public constant MOD = 6;
    uint256 public constant ENTRY_FEE = 0.1 ether;
    uint256 public constant PRIZE = 1 ether;

    event Played(address indexed player, bool win, uint256 blockNumber, uint256 roll);
    event Funded(address indexed from, uint256 amount);

    function isWinningBlock() public view returns (bool) {
        uint256 roll = block.number % MOD;
        return roll == 0;
    }

    function play() external payable {
        require(msg.value == ENTRY_FEE, "fee = 0.1 ETH");
        uint256 roll = block.number % MOD;
        bool win = roll == 0;
        if (win) {
            require(address(this).balance >= PRIZE, "empty");
            (bool ok, ) = msg.sender.call{value: PRIZE}("");
            require(ok, "pay failed");
        }
        emit Played(msg.sender, win, block.number, roll);
    }

    function fund() external payable {
        emit Funded(msg.sender, msg.value);
    }

    receive() external payable {
        emit Funded(msg.sender, msg.value);
    }
}
