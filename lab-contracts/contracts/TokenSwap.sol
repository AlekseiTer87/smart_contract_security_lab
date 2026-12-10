// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IPriceOracleView {
    function currentPrice() external view returns (uint256);
    function lastUpdated() external view returns (uint256);
}

/// @notice ETH-to-LUSD swap using the current oracle price.
contract TokenSwap {
    using SafeERC20 for IERC20;

    uint256 public constant PRICE_SCALE = 1e8;
    IERC20 public immutable lusd;
    IPriceOracleView public immutable oracle;
    uint256 public immutable maxPriceAge;

    event Swapped(address indexed account, uint256 ethIn, uint256 lusdOut);

    constructor(address oracle_, address lusd_, uint256 maxPriceAge_) {
        require(oracle_ != address(0) && lusd_ != address(0), "TokenSwap: zero address");
        require(maxPriceAge_ > 0, "TokenSwap: zero price age");
        oracle = IPriceOracleView(oracle_);
        lusd = IERC20(lusd_);
        maxPriceAge = maxPriceAge_;
    }

    function quote(uint256 amountInWei) public view returns (uint256) {
        require(amountInWei > 0, "TokenSwap: zero input");

        uint256 updatedAt = oracle.lastUpdated();
        require(
            block.timestamp <= updatedAt + maxPriceAge,
            "TokenSwap: stale oracle price"
        );

        uint256 price = oracle.currentPrice();
        return (amountInWei * price) / PRICE_SCALE;
    }

    function swap(uint256 minAmountOut, uint256 deadline) external payable {
        require(block.timestamp <= deadline, "TokenSwap: expired");
        uint256 amountOut = quote(msg.value);
        require(amountOut >= minAmountOut, "TokenSwap: insufficient output");

        lusd.safeTransfer(msg.sender, amountOut);
        emit Swapped(msg.sender, msg.value, amountOut);
    }
}
