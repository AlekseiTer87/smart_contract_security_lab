/* eslint-disable no-console */
"use strict";

const { runDeployment } = require("./deploy-core");
const tokenMint = require("./deploy-token-mint");
const reentrancy = require("./deploy-reentrancy");
const luckySix = require("./deploy-lucky-six");
const truncationVault = require("./deploy-truncation-vault");
const labUSD = require("./deploy-lab-usd");
const priceOracle = require("./deploy-price-oracle");
const tokenSwap = require("./deploy-token-swap");
const partnerRewards = require("./deploy-partner-rewards");

runDeployment([
  tokenMint,
  reentrancy,
  luckySix,
  truncationVault,
  labUSD,
  priceOracle,
  tokenSwap,
  partnerRewards,
]).catch((err) => {
  console.error("[lab-deployer] fatal:", err && err.stack ? err.stack : err);
  process.exit(1);
});
