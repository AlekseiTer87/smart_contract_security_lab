/* eslint-disable no-console */
"use strict";

const { runDeployment } = require("./deploy-core");
const tokenMint = require("./deploy-token-mint");
const reentrancy = require("./deploy-reentrancy");
const luckySix = require("./deploy-lucky-six");
const truncationVault = require("./deploy-truncation-vault");
const txOriginAuth = require("./deploy-tx-origin-auth");
const txOriginPhishing = require("./deploy-tx-origin-attack");
const delegatecallWallet = require("./deploy-unsafe-delegatecall-wallet");
const delegatecallPayload = require("./deploy-delegatecall-payload");

runDeployment([
  tokenMint, reentrancy, luckySix, truncationVault,
  txOriginAuth, txOriginPhishing, delegatecallWallet, delegatecallPayload,
]).catch((err) => {
  console.error("[lab-deployer] fatal:", err && err.stack ? err.stack : err);
  process.exit(1);
});
