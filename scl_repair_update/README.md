# Repair update for Smart Contract Security Lab (branch `test`)

This repair package is intended to be applied **after** the earlier `scl_test_update` package.

It addresses three problems:

1. The web UI now presents the two new areas as ordinary dApp features (`Partner Rewards` and `Smart Account`) and removes explanations of the underlying weaknesses and the obvious storage-overwrite control.
2. ABI loading is fault-tolerant. A missing ABI for a newly added scenario no longer leaves `state.config` unset and disables the four original contracts.
3. MetaMask/RPC connectivity is checked before connecting. The app verifies the lab RPC endpoint, chain ID, and student account. The OTS Bridge supports MetaMask browser-extension/private Host-Only origins, exposes student-account info via `/health`, and validates the sender of signed `eth_sendRawTransaction` requests as well as `eth_sendTransaction`.

## Apply

Extract this folder into the repository root, then run from the root on branch `test`:

```bash
git checkout test
python scl_repair_update/repair_update.py
git diff --check
```

Rebuild the changed services:

```bash
docker compose build ots-bridge webapp lab-deployer
docker compose up -d
```

Then check MetaMask:

- Network chain ID: `1337`
- RPC URL: `http://<VM_HOST_ONLY_IP>:8545` when the browser runs on the host OS; use `http://127.0.0.1:8545` only when the browser runs inside the VM.
- Selected account must equal the student address returned by `http://<VM_HOST_ONLY_IP>:8545/health` (field `studentAddress`).

If the `Local Eth Lab` network was added earlier with a different RPC URL, edit its RPC URL in MetaMask manually. The dApp cannot read or overwrite an already-saved RPC URL for an existing MetaMask network.

## Important

This package does not reset Geth data or redeploy existing contracts. It does not merge or push to GitHub. Verify the browser console, `/health`, and `docker compose logs -f ots-bridge geth` if a request still fails.
