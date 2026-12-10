// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface ITxOriginAuthWallet {
    function withdrawTo(address payable recipient) external;
}

/// @notice Intentionally vulnerable teaching contract.
/// The authorization check uses tx.origin instead of msg.sender.
contract TxOriginAuthWallet {
    address public immutable owner;

    event Withdrawn(address indexed recipient, uint256 amount);

    constructor(address owner_) {
        require(owner_ != address(0), "zero owner");
        owner = owner_;
    }

    receive() external payable {}

    function withdrawTo(address payable recipient) external {
        require(tx.origin == owner, "not owner");
        require(recipient != address(0), "zero recipient");

        uint256 amount = address(this).balance;
        require(amount > 0, "empty wallet");

        (bool ok, ) = recipient.call{value: amount}("");
        require(ok, "transfer failed");

        emit Withdrawn(recipient, amount);
    }
}

/// @notice Intermediary used to demonstrate the tx.origin authorization flaw.
/// The owner calls this contract; it forwards the withdrawal to the vulnerable wallet.
contract TxOriginPhishing {
    ITxOriginAuthWallet public immutable target;
    address public immutable owner;

    event FundsCaptured(uint256 amount);
    event FundsCollected(address indexed recipient, uint256 amount);

    constructor(address wallet_, address owner_) {
        require(wallet_ != address(0) && owner_ != address(0), "zero address");
        target = ITxOriginAuthWallet(wallet_);
        owner = owner_;
    }

    function trick() external {
        require(msg.sender == owner, "demo owner only");
        target.withdrawTo(payable(address(this)));
        emit FundsCaptured(address(this).balance);
    }

    function collect(address payable recipient) external {
        require(msg.sender == owner, "demo owner only");
        require(recipient != address(0), "zero recipient");

        uint256 amount = address(this).balance;
        require(amount > 0, "no captured funds");

        (bool ok, ) = recipient.call{value: amount}("");
        require(ok, "collection failed");

        emit FundsCollected(recipient, amount);
    }

    receive() external payable {}
}
