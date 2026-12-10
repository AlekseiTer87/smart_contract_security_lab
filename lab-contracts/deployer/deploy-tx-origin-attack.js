/* eslint-disable no-console */
"use strict";

const path = require("path");

module.exports = {
  id: "tx-origin-phishing",
  name: "TxOriginPhishing",
  sourcePath: path.join(__dirname, "contracts", "TxOriginAuth.sol"),
  getConstructorArgs: async ({ accounts, manifest }) => {
    const wallet = manifest.contracts?.["tx-origin-auth"]?.address;
    const owner = accounts?.student?.address;
    if (!wallet || !owner) {
      throw new Error("TxOriginAuthWallet or student address is missing");
    }
    return [wallet, owner];
  },
};
