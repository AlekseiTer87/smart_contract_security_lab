// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice ERC20 asset used as the quote token in the local ETH market.
contract LabUSD is ERC20 {
    uint256 public constant INITIAL_SUPPLY = 1_000_000 ether;

    constructor() ERC20("Lab Dollar", "LUSD") {
        _mint(msg.sender, INITIAL_SUPPLY);
    }
}
