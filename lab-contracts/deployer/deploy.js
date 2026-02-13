/* eslint-disable no-console */
"use strict";

const { runDeployment } = require("./deploy-core");
const tokenMint = require("./deploy-token-mint");
const reentrancy = require("./deploy-reentrancy");
const luckySix = require("./deploy-lucky-six");
const truncationVault = require("./deploy-truncation-vault");

runDeployment([tokenMint, reentrancy, luckySix, truncationVault]).catch((err) => {
  console.error("[lab-deployer] fatal:", err && err.stack ? err.stack : err);
  process.exit(1);
});
