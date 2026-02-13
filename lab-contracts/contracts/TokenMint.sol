// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract TokenMint is ERC20, Ownable {
    uint256 public constant EXCHANGE_RATE = 1000; // tokens per 1 ETH

    constructor() ERC20("Lab1 Token", "LAB1") Ownable(msg.sender) {
        _mint(address(this), 1_000_000 ether);
    }

    function buyTokens() external payable {
        require(msg.value > 0, "no eth sent");
        uint256 tokenAmount = msg.value * EXCHANGE_RATE;
        require(balanceOf(address(this)) >= tokenAmount, "low liquidity");
        _transfer(address(this), msg.sender, tokenAmount);
    }

    function withdrawEther(uint256 amount) external onlyOwner {
        (bool ok, ) = owner().call{value: amount}("");
        require(ok, "eth transfer failed");
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    receive() external payable {}
}
