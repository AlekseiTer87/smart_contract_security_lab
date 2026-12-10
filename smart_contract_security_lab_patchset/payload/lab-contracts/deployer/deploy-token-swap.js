/* eslint-disable no-console */
"use strict";

const path = require("path");
const { ethers } = require("ethers");

const TARGET_RESERVE = ethers.parseUnits("100000", 18);

module.exports = {
  id: "token-swap",
  name: "TokenSwap",
  sourcePath: path.join(__dirname, "contracts", "TokenSwap.sol"),
  getConstructorArgs: ({ manifest }) => {
    const oracle = manifest.contracts?.["price-oracle"]?.address;
    const token = manifest.contracts?.["lab-usd"]?.address;
    if (!oracle || !token) {
      throw new Error("TokenSwap requires LabUSD and PriceOracle to be deployed first");
    }
    return [oracle, token, 45];
  },
  postDeploy: async ({ provider, contract, accounts, manifest }) => {
    const tokenAddress = manifest.contracts?.["lab-usd"]?.address;
    const deployerAccount = Array.isArray(accounts?.hidden)
      ? accounts.hidden.find((account) => String(account?.name) === "hidden1")
      : null;
    if (!tokenAddress || !deployerAccount?.privateKey) {
      throw new Error("Cannot fund TokenSwap: LabUSD or hidden1 account is missing");
    }

    const rawKey = String(deployerAccount.privateKey);
    const wallet = new ethers.Wallet(
      rawKey.startsWith("0x") ? rawKey : "0x" + rawKey,
      provider
    );
    const token = new ethers.Contract(
      tokenAddress,
      [
        "function balanceOf(address) view returns (uint256)",
        "function transfer(address,uint256) returns (bool)",
      ],
      wallet
    );

    const currentReserve = await token.balanceOf(contract.target);
    if (currentReserve < TARGET_RESERVE) {
      const tx = await token.transfer(contract.target, TARGET_RESERVE - currentReserve);
      await tx.wait();
      console.log("[lab-deployer] TokenSwap reserve funded to 100000 LUSD");
    } else {
      console.log("[lab-deployer] TokenSwap reserve already sufficient");
    }
  },
};
