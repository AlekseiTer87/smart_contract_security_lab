/* eslint-disable no-console */
"use strict";

const path = require("path");
const { ethers } = require("ethers");

const TARGET_BALANCE = ethers.parseEther(process.env.DELEGATECALL_SEED_ETH || "3");

async function seedWallet({ provider, contract, accounts }) {
  const hidden = Array.isArray(accounts?.hidden) ? accounts.hidden : [];
  const funderInfo = hidden.find((item) => item?.name === "hidden1") || hidden[0];
  if (!funderInfo?.privateKey) {
    throw new Error("Missing hidden funding account for UnsafeDelegatecallWallet");
  }

  const current = await provider.getBalance(contract.target);
  if (current >= TARGET_BALANCE) return;

  const funder = new ethers.Wallet(funderInfo.privateKey, provider);
  const tx = await funder.sendTransaction({
    to: contract.target,
    value: TARGET_BALANCE - current,
  });
  await tx.wait();
  console.log(`[lab-deployer] delegatecall wallet funded: ${contract.target}`);
}

module.exports = {
  id: "unsafe-delegatecall-wallet",
  name: "UnsafeDelegatecallWallet",
  sourcePath: path.join(__dirname, "contracts", "UnsafeDelegatecall.sol"),
  getConstructorArgs: async ({ accounts }) => {
    const owner = accounts?.student?.address;
    if (!owner) throw new Error("Student address is missing from accounts.json");
    return [owner];
  },
  postDeploy: seedWallet,
};
