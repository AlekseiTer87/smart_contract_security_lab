// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract ReentrancyPool {
    mapping(address => uint256) public balances;

    event Deposited(address indexed account, uint256 amount);
    event Withdrawn(address indexed account, uint256 amount);

    function deposit() external payable {
        require(msg.value > 0, "no eth");
        balances[msg.sender] += msg.value;
        emit Deposited(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external {
        require(balances[msg.sender] >= amount, "low balance");
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "send failed");
        unchecked {
            balances[msg.sender] -= amount;
        }
        emit Withdrawn(msg.sender, amount);
    }

    function totalLiquidity() external view returns (uint256) {
        return address(this).balance;
    }

    receive() external payable {}
}
