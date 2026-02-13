/* eslint-disable no-console */
"use strict";

const fs = require("fs");

const GETH_RPC_URL = process.env.GETH_RPC_URL || "http://geth:8545";
const SIGNER_ADDRESS_FILE = process.env.SIGNER_ADDRESS_FILE || "/data/validator.address";
const ACCOUNTS_JSON = process.env.ACCOUNTS_JSON || "/data/lab-accounts/accounts.json";

const STUDENT_TARGET_ETH = BigInt(process.env.STUDENT_TARGET_ETH || "10");
const HIDDEN_TARGET_ETH = BigInt(process.env.HIDDEN_TARGET_ETH || "250");
const WEI_PER_ETH = 10n ** 18n;

const STUDENT_TARGET_WEI = STUDENT_TARGET_ETH * WEI_PER_ETH;
const HIDDEN_TARGET_WEI = HIDDEN_TARGET_ETH * WEI_PER_ETH;

const TX_MAX_FEE_PER_GAS = process.env.TX_MAX_FEE_PER_GAS || "0x3b9aca00"; // 1 gwei
const TX_MAX_PRIORITY_FEE_PER_GAS = process.env.TX_MAX_PRIORITY_FEE_PER_GAS || "0x0";
const TX_GAS = process.env.TX_GAS || "0x5208"; // 21000

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeAddress(addr) {
  const s = String(addr || "").trim().toLowerCase();
  if (!s) return "";
  return s.startsWith("0x") ? s : `0x${s}`;
}

function hexToBigInt(hex) {
  if (!hex || hex === "0x") return 0n;
  return BigInt(hex);
}

function bigIntToHex(bn) {
  return "0x" + bn.toString(16);
}

async function rpc(method, params) {
  const res = await fetch(GETH_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(json.error.message || "RPC error");
  }
  return json.result;
}

async function waitForRpc() {
  const timeoutMs = Number.parseInt(process.env.WAIT_RPC_TIMEOUT_MS || "60000", 10);
  const deadline = Date.now() + timeoutMs;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      await rpc("eth_blockNumber", []);
      return;
    } catch (e) {
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for geth RPC at ${GETH_RPC_URL}: ${e.message}`);
      }
      await sleep(1000);
    }
  }
}

async function waitForFile(path) {
  const timeoutMs = Number.parseInt(process.env.WAIT_FILE_TIMEOUT_MS || "60000", 10);
  const deadline = Date.now() + timeoutMs;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      fs.accessSync(path, fs.constants.R_OK);
      return;
    } catch (e) {
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for file: ${path}`);
      }
      await sleep(500);
    }
  }
}

async function sendValue(signer, to, valueWei) {
  const tx = {
    from: signer,
    to,
    value: bigIntToHex(valueWei),
    gas: TX_GAS,
    maxFeePerGas: TX_MAX_FEE_PER_GAS,
    maxPriorityFeePerGas: TX_MAX_PRIORITY_FEE_PER_GAS,
  };

  const txHash = await rpc("eth_sendTransaction", [tx]);
  return txHash;
}

async function waitForReceipt(txHash) {
  const timeoutMs = Number.parseInt(process.env.WAIT_RECEIPT_TIMEOUT_MS || "120000", 10);
  const deadline = Date.now() + timeoutMs;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const receipt = await rpc("eth_getTransactionReceipt", [txHash]);
    if (receipt) return receipt;
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for receipt: ${txHash}`);
    }
    await sleep(1000);
  }
}

async function topUpToTarget({ signer, addr, targetWei, label }) {
  const balanceHex = await rpc("eth_getBalance", [addr, "latest"]);
  const balanceWei = hexToBigInt(balanceHex);

  if (balanceWei >= targetWei) {
    console.log(`[prefund] ${label} ${addr} already has ${balanceWei} wei >= target ${targetWei} wei; skipping`);
    return;
  }

  const diffWei = targetWei - balanceWei;
  console.log(`[prefund] funding ${label} ${addr} with +${diffWei} wei (current ${balanceWei}, target ${targetWei})...`);
  const txHash = await sendValue(signer, addr, diffWei);
  console.log(`[prefund] tx sent: ${txHash}`);
  await waitForReceipt(txHash);
  console.log(`[prefund] tx mined: ${txHash}`);
}

async function main() {
  await waitForRpc();
  await waitForFile(SIGNER_ADDRESS_FILE);
  await waitForFile(ACCOUNTS_JSON);

  const signer = normalizeAddress(fs.readFileSync(SIGNER_ADDRESS_FILE, "utf8"));
  if (!signer) {
    throw new Error(`Empty signer address file: ${SIGNER_ADDRESS_FILE}`);
  }

  const accounts = JSON.parse(fs.readFileSync(ACCOUNTS_JSON, "utf8"));
  const studentAddr = normalizeAddress(accounts?.student?.address);
  if (!studentAddr) {
    throw new Error(`Missing student address in ${ACCOUNTS_JSON}`);
  }

  const hidden = Array.isArray(accounts?.hidden) ? accounts.hidden : [];

  console.log(`[prefund] signer: ${signer}`);
  console.log(`[prefund] targets: student=${STUDENT_TARGET_WEI} wei, hidden=${HIDDEN_TARGET_WEI} wei`);

  await topUpToTarget({ signer, addr: studentAddr, targetWei: STUDENT_TARGET_WEI, label: "student" });

  for (const h of hidden) {
    const addr = normalizeAddress(h?.address);
    if (!addr) continue;
    const name = String(h?.name || "hidden");
    await topUpToTarget({ signer, addr, targetWei: HIDDEN_TARGET_WEI, label: name });
  }

  console.log("[prefund] done");
}

main().catch((err) => {
  console.error("[prefund] fatal:", err && err.stack ? err.stack : err);
  process.exit(1);
});

