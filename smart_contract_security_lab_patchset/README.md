# Patch package: Smart Contract Security Lab (`test`)

This package applies the requested scenario replacement to the repository at the verified `test` branch baseline.

## Contents

- Four new contracts: `LabUSD`, `PriceOracle`, `TokenSwap`, `PartnerRewards`.
- Four deploy modules and the updated deploy entrypoint / Dockerfile.
- `oracle-feeder`, a Python Web3 service that signs transactions with `hidden2`.
- A replacement web UI with `Market Swap` and `Partner Rewards` tabs.
- `apply_patch.py`, which updates the existing Compose file, deployment core, web app JavaScript, ABI synchronization and deployment manifest, and removes obsolete scenario files.

## Apply to the repository

Extract the archive into the root of a clean checkout of branch `test`, preserving folders, then run:

```bash
python smart_contract_security_lab_patchset/apply_patch.py
git diff --check
 git status --short
```

The script refuses to run from another branch or when tracked files already have local changes. It checks each source anchor and stops on a mismatch. Apply it to a clean checkout and review the resulting diff before committing.

Build and start the environment:

```bash
docker compose build lab-deployer oracle-feeder webapp
docker compose up -d --build
```

Inspect deployment and price-feed logs:

```bash
docker compose logs -f lab-deployer oracle-feeder
```

Open the web UI at `http://<VM-host>:8080` and connect the student account to the chain-1337 RPC endpoint.

## Removed files and references

The patch removes these six old scenario files:

- `lab-contracts/contracts/TxOriginAuth.sol`
- `lab-contracts/contracts/UnsafeDelegatecall.sol`
- `lab-contracts/deployer/deploy-tx-origin-auth.js`
- `lab-contracts/deployer/deploy-tx-origin-attack.js`
- `lab-contracts/deployer/deploy-unsafe-delegatecall-wallet.js`
- `lab-contracts/deployer/deploy-delegatecall-payload.js`

It also removes the four obsolete web ABI files (`DelegatecallPayload.json`, `TxOriginAuthWallet.json`, `TxOriginPhishing.json`, `UnsafeDelegatecallWallet.json`) and the stale `scl_repair_update/` helper directory. Old runtime ABI files and manifest keys are pruned from the persistent volume during deployment.

## Important behavior

- `PriceOracle` accepts updates only from `hidden2`; the initial price is `$85.00`, represented with 8 decimals.
- Contract subscribers are called synchronously and a reverting callback reverts the entire price update.
- `TokenSwap` rejects stale prices after 45 seconds and checks `minAmountOut` and `deadline`.
- `PartnerRewards.claimReward()` deliberately ignores the low-level call result as the educational scenario requires. Effects occur before the call; this is not a reentrancy scenario.
- The feeder waits for a receipt and advances its local price only when `receipt.status == 1`.
- The deployment core prunes obsolete manifest entries and ABI files from the persistent `geth-data` volume. The webapp sync scripts also remove stale copied ABI files before syncing.

The patch does not reset the Geth chain or erase its historical transactions. Old deployments may remain visible in the explorer, but they are no longer referenced by the manifest or redeployed. `docker compose down -v` would reset the entire lab, including Geth accounts and chain data; do not use it unless a full reset is intended.

## Validation notes

The patch is designed for the repository's existing Node 20 / solc 0.8.33 / OpenZeppelin 5.4.0 stack. The accompanying runtime checks in the delivery summary describe which static checks were actually run in the current environment. A Docker/EVM integration run is still required on the lab VM.
