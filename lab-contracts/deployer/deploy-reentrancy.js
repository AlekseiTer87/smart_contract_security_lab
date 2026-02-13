/* eslint-disable no-console */
"use strict";

const path = require("path");
const { ethers } = require("ethers");

const TARGET_SEED_ETH = BigInt(process.env.REENTRANCY_SEED_ETH || "50");
const WEI_PER_ETH = 10n ** 18n;
const TARGET_SEED_WEI = TARGET_SEED_ETH * WEI_PER_ETH;

function normalizeAddress(addr) {
  const s = String(addr || "").trim().toLowerCase();
  if (!s) return "";
  return s.startsWith("0x") ? s : `0x${s}`;
}

async function seedHiddenAccounts({ provider, contract, accounts }) {
  const hidden = Array.isArray(accounts?.hidden) ? accounts.hidden : [];
  if (hidden.length === 0) return;

  for (const h of hidden) {
    const pk = String(h?.privateKey || "");
    const addr = normalizeAddress(h?.address);
    if (!pk || !addr) continue;

    const wallet = new ethers.Wallet(pk.startsWith("0x") ? pk : `0x${pk}`, provider);
    const current = await contract.balances(wallet.address);
    if (current >= TARGET_SEED_WEI) {
      console.log(`[lab-deployer] reentrancy: ${wallet.address} already seeded ${current} wei`);
      continue;
    }

    const delta = TARGET_SEED_WEI - current;
    console.log(`[lab-deployer] reentrancy: seeding ${wallet.address} +${delta} wei`);
    const tx = await contract.connect(wallet).deposit({ value: delta, gasLimit: 200000 });
    await tx.wait();
  }
}

module.exports = {
  id: "reentrancy-pool",
  name: "ReentrancyPool",
  sourcePath: path.join(__dirname, "contracts", "ReentrancyPool.sol"),
  postDeploy: async ({ provider, contract, accounts }) => {
    await seedHiddenAccounts({ provider, contract, accounts });
  },
};
