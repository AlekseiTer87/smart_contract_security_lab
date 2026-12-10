// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IPriceUpdateSubscriber {
    function onPriceUpdate(uint256 newPrice, uint256 updatedAt) external;
}

/// @notice Local ETH/USD feed; price values use 8 decimals.
/// @dev Subscriber callbacks are intentionally not isolated. A single
/// reverting subscriber reverts the entire update, including state writes.
contract PriceOracle {
    uint256 public constant PRICE_DECIMALS = 8;
    uint256 public constant INITIAL_PRICE = 8_500_000_000; // $85.00
    uint256 public constant MIN_PRICE = 7_000_000_000;     // $70.00
    uint256 public constant MAX_PRICE = 10_000_000_000;    // $100.00

    address public immutable updater;
    uint256 public currentPrice;
    uint256 public lastUpdated;

    address[] private subscribers;
    mapping(address => bool) public isSubscriber;

    event PriceUpdated(uint256 price, uint256 updatedAt);
    event SubscriberAdded(address indexed subscriber);

    modifier onlyUpdater() {
        require(msg.sender == updater, "PriceOracle: not updater");
        _;
    }

    constructor(address updater_) {
        require(updater_ != address(0), "PriceOracle: zero updater");
        updater = updater_;
        currentPrice = INITIAL_PRICE;
        lastUpdated = block.timestamp;
        emit PriceUpdated(INITIAL_PRICE, block.timestamp);
    }

    /// @notice Subscribe the calling contract to price notifications.
    function subscribe() external {
        require(msg.sender.code.length > 0, "PriceOracle: contract only");
        require(!isSubscriber[msg.sender], "PriceOracle: already subscribed");
        isSubscriber[msg.sender] = true;
        subscribers.push(msg.sender);
        emit SubscriberAdded(msg.sender);
    }

    function subscriberCount() external view returns (uint256) {
        return subscribers.length;
    }

    function subscriberAt(uint256 index) external view returns (address) {
        return subscribers[index];
    }

    /// @notice Publish a new price and synchronously notify all subscribers.
    function updatePrice(uint256 newPrice) external onlyUpdater {
        require(
            newPrice >= MIN_PRICE && newPrice <= MAX_PRICE,
            "PriceOracle: price out of range"
        );

        currentPrice = newPrice;
        lastUpdated = block.timestamp;

        uint256 count = subscribers.length;
        for (uint256 i = 0; i < count; i++) {
            IPriceUpdateSubscriber(subscribers[i]).onPriceUpdate(newPrice, lastUpdated);
        }

        emit PriceUpdated(newPrice, lastUpdated);
    }
}
