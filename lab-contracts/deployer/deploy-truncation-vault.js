/* eslint-disable no-console */
"use strict";

const path = require("path");
const { ethers } = require("ethers");

const TARGET_SEED_ETH = BigInt(process.env.TRUNCATION_VAULT_SEED_ETH || "10");
const WEI_PER_ETH = 10n ** 18n;
const TARGET_SEED_WEI = TARGET_SEED_ETH * WEI_PER_ETH;

function normalizeAddress(addr) {
  const s = String(addr || "").trim().toLowerCase();
  if (!s) return "";
  return s.startsWith("0x") ? s : `0x${s}`;
}

async function seedVault({ provider, contract, accounts }) {
  const hidden = Array.isArray(accounts?.hidden) ? accounts.hidden : [];
  if (hidden.length === 0) return;
  if (TARGET_SEED_WEI === 0n) return;

  const totalTarget = TARGET_SEED_WEI * BigInt(hidden.length);
  const current = await provider.getBalance(contract.target);
  if (current >= totalTarget) {
    console.log(`[lab-deployer] truncation-vault: already funded ${current} wei`);
    return;
  }

  let remaining = totalTarget - current;
  for (const h of hidden) {
    if (remaining === 0n) break;
    const pk = String(h?.privateKey || "");
    const addr = normalizeAddress(h?.address);
    if (!pk || !addr) continue;

    const wallet = new ethers.Wallet(pk.startsWith("0x") ? pk : `0x${pk}`, provider);
    const value = remaining > TARGET_SEED_WEI ? TARGET_SEED_WEI : remaining;
    console.log(`[lab-deployer] truncation-vault: funding ${wallet.address} -> ${contract.target} (${value} wei)`);
    const tx = await contract.connect(wallet).fund({ value, gasLimit: 100000 });
    await tx.wait();
    remaining -= value;
  }
}

module.exports = {
  id: "truncation-vault",
  name: "TruncationVault",
  sourcePath: path.join(__dirname, "contracts", "TruncationVault.sol"),
  postDeploy: async ({ provider, contract, accounts }) => {
    await seedVault({ provider, contract, accounts });
  },
};
