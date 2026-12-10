const path = require("path");

module.exports = {
  id: "price-oracle",
  name: "PriceOracle",
  sourcePath: path.join(__dirname, "contracts", "PriceOracle.sol"),
  getConstructorArgs: ({ accounts }) => {
    const hidden2 = Array.isArray(accounts?.hidden)
      ? accounts.hidden.find((account) => String(account?.name) === "hidden2")
      : null;
    if (!hidden2?.address) {
      throw new Error("PriceOracle requires hidden2 in /data/lab-accounts/accounts.json");
    }
    return [hidden2.address];
  },
};
