#!/usr/bin/env python3
"""Repair the Smart Contract Security Lab test-branch update.

Run from the repository root on branch `test`:
    python scl_repair_update/repair_update.py

This patch assumes the previous `scl_test_update/apply_update.py` was applied.
It keeps the changes local and does not commit or push anything.
"""
from __future__ import annotations

import argparse
import re
import subprocess
from pathlib import Path

ROOT = Path.cwd()


def read(rel: str) -> str:
    p = ROOT / rel
    if not p.is_file():
        raise RuntimeError(f"Required file not found: {rel}")
    return p.read_text(encoding="utf-8")


def write(rel: str, content: str) -> None:
    (ROOT / rel).write_text(content, encoding="utf-8")
    print(f"updated {rel}")


def replace_once(content: str, old: str, new: str, rel: str) -> str:
    count = content.count(old)
    if count != 1:
        raise RuntimeError(f"Expected exactly one anchor in {rel}, found {count}: {old[:90]!r}")
    return content.replace(old, new, 1)


def replace_regex_once(content: str, pattern: str, replacement: str, rel: str) -> str:
    result, count = re.subn(pattern, replacement, content, count=1, flags=re.S)
    if count != 1:
        raise RuntimeError(f"Expected exactly one regex match in {rel}, found {count}: {pattern[:100]!r}")
    return result


def patch_html() -> None:
    rel = "webapp/index.html"
    s = read(rel)
    s = replace_once(
        s,
        '      <button class="tab" data-tab="txorigin">Tx.Origin Trap</button>\n      <button class="tab" data-tab="delegate">Delegatecall Lab</button>\n',
        '      <button class="tab" data-tab="txorigin">Partner Rewards</button>\n      <button class="tab" data-tab="delegate">Smart Account</button>\n',
        rel,
    )

    new_sections = '''      <section id="tab-txorigin" class="tabpane">
        <h2>Partner Rewards</h2>
        <div class="grid">
          <div class="card">
            <div class="row"><span>Partner account balance</span><span id="txOriginWalletBalance">-</span></div>
            <div class="row"><span>Available rewards</span><span id="txOriginCapturedBalance">-</span></div>
            <div class="row"><span>Account</span><span id="txOriginOwner" class="mono">-</span></div>
          </div>
          <div class="card">
            <h3>Partner account</h3>
            <div class="muted">Connect your wallet to access partner benefits.</div>
            <button id="txOriginTrick">Connect partner service</button>
          </div>
          <div class="card">
            <h3>Rewards</h3>
            <div class="muted">Available rewards can be collected to your connected account.</div>
            <button id="txOriginCollect" class="secondary">Claim rewards</button>
          </div>
        </div>
      </section>

      <section id="tab-delegate" class="tabpane">
        <h2>Smart Account</h2>
        <div class="grid">
          <div class="card">
            <div class="row"><span>Available balance</span><span id="delegateWalletBalance">-</span></div>
            <div class="row"><span>Account</span><span id="delegateWalletOwner" class="mono">-</span></div>
            <div class="row"><span>Automation module</span><span id="delegatePayloadAddress" class="mono">-</span></div>
          </div>
          <div class="card">
            <h3>Account automation</h3>
            <div class="muted">Run the selected account automation.</div>
            <button id="delegateDrain">Run automation</button>
          </div>
        </div>
      </section>
'''
    s = replace_regex_once(
        s,
        r'      <section id="tab-txorigin" class="tabpane">.*?      </section>\s*\n\s*<section id="tab-delegate" class="tabpane">.*?      </section>\s*',
        new_sections,
        rel,
    )
    write(rel, s)


def patch_app() -> None:
    rel = "webapp/app.js"
    s = read(rel)

    safe_loader = '''async function loadConfig() {
  const res = await fetch("./data/deployments.json", { cache: "no-store" });
  if (!res.ok) throw new Error(`deployments.json HTTP ${res.status}`);

  const raw = await res.text();
  if (raw === state.configRaw && state.config) return false;

  const parsed = JSON.parse(raw);
  const nextAbis = {};
  const missing = [];

  // Load ABI files independently. A missing ABI for a newly added exercise must
  // not prevent the original contracts from loading and accepting transactions.
  for (const [label, id] of Object.entries(CONTRACT_IDS)) {
    const entry = parsed.contracts?.[id];
    if (!entry) {
      missing.push(label);
      continue;
    }

    try {
      const abiPath = `./data/${entry.abiFile}`;
      const abiRes = await fetch(abiPath, { cache: "no-store" });
      if (!abiRes.ok) throw new Error(`HTTP ${abiRes.status}`);
      nextAbis[id] = await abiRes.json();
    } catch (err) {
      missing.push(`${label} (${err.message})`);
      log(`ABI unavailable for ${label}: ${err.message}`);
    }
  }

  // Commit the deployment manifest even when one optional ABI is missing.
  state.configRaw = raw;
  state.config = parsed;
  state.abis = nextAbis;
  renderAddresses();

  const loaded = Object.keys(nextAbis).length;
  $("loadStatus").textContent = missing.length
    ? `Contract data loaded: ${loaded}; unavailable: ${missing.join(", ")}`
    : `Contract data loaded: ${loaded}.`;
  return true;
}
'''
    s = replace_regex_once(s, r'async function loadConfig\(\) \{.*?\n\}\s*function renderAddresses\(\)', safe_loader + '\nfunction renderAddresses()', rel)

    # Replace the previous network helper with an endpoint check and a proper
    # add-then-switch sequence for a network that is not yet in MetaMask.
    network_helpers = '''function labRpcUrl() {
  const host = window.location.hostname || "127.0.0.1";
  return `http://${host}:8545`;
}

async function callLabRpc(method, params = []) {
  const response = await fetch(labRpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`Lab RPC HTTP ${response.status} at ${labRpcUrl()}`);
  const payload = await response.json();
  if (payload.error) throw new Error(`Lab RPC ${method}: ${payload.error.message || payload.error.code}`);
  return payload.result;
}

async function verifyLabRpc() {
  const expected = getExpectedChainId();
  const [chainHex, nodeAccounts] = await Promise.all([
    callLabRpc("eth_chainId"),
    callLabRpc("eth_accounts"),
  ]);
  const actual = Number.parseInt(chainHex, 16);
  if (expected && actual !== expected) {
    throw new Error(`Lab RPC chain mismatch: expected ${expected}, received ${actual}. Check the VM address and RPC port 8545.`);
  }
  const studentAddress = Array.isArray(nodeAccounts) ? nodeAccounts[0] : null;
  if (!studentAddress) throw new Error("Lab RPC did not expose the student account. Check the Geth and OTS Bridge containers.");
  return { studentAddress, chainId: actual };
}

async function verifyMetaMaskRpc(lab) {
  const [walletChainHex, labHeadHex, walletHeadHex] = await Promise.all([
    window.ethereum.request({ method: "eth_chainId" }),
    callLabRpc("eth_blockNumber"),
    window.ethereum.request({ method: "eth_blockNumber" }),
  ]);
  if (Number.parseInt(walletChainHex, 16) !== lab.chainId) {
    throw new Error(`MetaMask is connected to chain ${Number.parseInt(walletChainHex, 16)}, but the lab RPC is chain ${lab.chainId}.`);
  }

  // Compare hashes at a common block height. This catches an old localhost RPC
  // URL even when both endpoints happen to use the same chain ID.
  const labHead = BigInt(labHeadHex);
  const walletHead = BigInt(walletHeadHex);
  const commonHeight = labHead < walletHead ? labHead : walletHead;
  const tag = `0x${commonHeight.toString(16)}`;
  const [labBlock, walletBlock] = await Promise.all([
    callLabRpc("eth_getBlockByNumber", [tag, false]),
    window.ethereum.request({ method: "eth_getBlockByNumber", params: [tag, false] }),
  ]);
  if (!labBlock || !walletBlock || String(labBlock.hash).toLowerCase() !== String(walletBlock.hash).toLowerCase()) {
    throw new Error(`MetaMask RPC does not point to this lab VM. Set its RPC URL to ${labRpcUrl()} and retry.`);
  }
}

async function ensureExpectedNetwork() {
  const expected = getExpectedChainId();
  if (!expected || !window.ethereum) return;

  const targetHex = toHexChainId(expected);
  const currentHex = await window.ethereum.request({ method: "eth_chainId" });
  if (currentHex === targetHex) return;

  try {
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: targetHex }],
    });
  } catch (err) {
    if (err && err.code === 4902) {
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId: targetHex,
          chainName: "Local Eth Lab",
          rpcUrls: [labRpcUrl()],
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          blockExplorerUrls: [`http://${window.location.hostname}:5100`],
        }],
      });
      // MetaMask may add a network without selecting it; request the switch too.
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: targetHex }],
      });
    } else {
      throw err;
    }
  }
}
'''
    s = replace_regex_once(s, r'async function ensureExpectedNetwork\(\) \{.*?\n\}\s*function initWalletListeners\(\)', network_helpers + '\nfunction initWalletListeners()', rel)

    # Validate that the selected MetaMask account is the student account accepted
    # by the filtered RPC proxy; give an actionable error before any button is used.
    connect = '''async function connectWallet() {
  if (!window.ethereum) {
    alert("MetaMask not found");
    return;
  }

  await ensureExpectedNetwork();
  const lab = await verifyLabRpc();
  const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
  if (!Array.isArray(accounts) || !accounts[0]) throw new Error("No wallet account selected in MetaMask");

  const normalize = (address) => String(address || "").toLowerCase();
  if (normalize(accounts[0]) !== normalize(lab.studentAddress)) {
    throw new Error(`Select the lab student account in MetaMask: ${lab.studentAddress}. The RPC proxy only accepts this account.`);
  }

  const provider = new ethers.BrowserProvider(window.ethereum);
  await verifyMetaMaskRpc(lab);
  const signer = await provider.getSigner();
  const network = await provider.getNetwork();

  state.provider = provider;
  state.signer = signer;
  state.account = accounts[0];
  state.chainId = Number(network.chainId);
  if (!isExpectedChain(state.chainId)) {
    throw new Error(`Wrong network in MetaMask. Expected chain ${getExpectedChainId()}, got ${state.chainId}`);
  }

  const bal = await state.provider.getBalance(state.account);
  updateConnectionStatus(bal);
  log(`Connected to Local Eth Lab RPC ${labRpcUrl()} as ${state.account}`);
  await refreshAllSafe();
}
'''
    s = replace_regex_once(s, r'async function connectWallet\(\) \{.*?\n\}\s*function contractFor\(', connect + '\nfunction contractFor(', rel)

    # Remove the storage-overwrite operation from the public-facing application.
    s = replace_regex_once(
        s,
        r'\nasync function handleDelegateOverwriteOwner\(\) \{.*?\n\}\n',
        '\n',
        rel,
    )
    old_listener = '  $("delegateOverwriteOwner").addEventListener("click", () => handleDelegateOverwriteOwner().catch((e) => alert(uiErrorMessage(e))));\n'
    if old_listener in s:
        s = s.replace(old_listener, "", 1)

    write(rel, s)


def patch_ots_bridge() -> None:
    rel = "ots-bridge/server.js"
    s = read(rel)

    s = replace_once(
        s,
        'const express = require("express");\n',
        'const express = require("express");\nconst { Transaction } = require("ethers");\n',
        rel,
    )
    s = replace_once(
        s,
        'const CORS_ALLOW_ANY = (process.env.CORS_ALLOW_ANY || "false") === "true";\n',
        'const CORS_ALLOW_ANY = (process.env.CORS_ALLOW_ANY || "false") === "true";\n'
        'const CORS_ALLOW_PRIVATE_NETWORKS = (process.env.CORS_ALLOW_PRIVATE_NETWORKS || "false") === "true";\n',
        rel,
    )

    s = replace_once(
        s,
        '  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");\n',
        '  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");\n'
        '  if (req.headers["access-control-request-private-network"] === "true") {\n'
        '    res.setHeader("Access-Control-Allow-Private-Network", "true");\n'
        '  }\n',
        rel,
    )

    cors_fn = '''function isAllowedOrigin(origin) {
  // Requests without an Origin header need no CORS response headers.
  if (!origin) return false;
  if (CORS_ALLOW_ANY) return true;
  if (REMIX_ALLOWED_ORIGINS.has(origin)) return true;
  if (origin === "chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn") return true;
  if (origin.startsWith("moz-extension://")) return true;

  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:") return false;
  const host = parsed.hostname;
  if (host === "localhost" || host === "127.0.0.1") return true;
  if (!CORS_ALLOW_PRIVATE_NETWORKS) return false;

  // Allow the host-only/private IPv4 networks commonly used to reach the VM.
  const octets = host.split(".").map((part) => Number(part));
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = octets;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
'''
    s = replace_regex_once(s, r'function isAllowedOrigin\(origin\) \{.*?\n\}', cors_fn, rel)

    s = replace_once(
        s,
        'app.get("/health", (req, res) => {\n  res.json({ status: "ok" });\n});\n',
        'app.get("/health", (req, res) => {\n  res.json({ status: "ok", chainId: process.env.CHAIN_ID || "1337", studentAddress: getStudentAddress() });\n});\n',
        rel,
    )

    s = replace_once(
        s,
        '    } else if (method === "eth_sendTransaction") {\n      result = await forwardRestrictedSendTransaction(params);\n',
        '    } else if (method === "eth_sendTransaction") {\n      result = await forwardRestrictedSendTransaction(params);\n'
        '    } else if (method === "eth_sendRawTransaction") {\n'
        '      result = await forwardRestrictedRawTransaction(params);\n',
        rel,
    )

    raw_forwarder = '''async function forwardRestrictedRawTransaction(params) {
  const rawTx = params && params[0];
  if (typeof rawTx !== "string" || !rawTx.startsWith("0x")) {
    throw new Error("invalid raw transaction");
  }

  let parsed;
  try {
    parsed = Transaction.from(rawTx);
  } catch (err) {
    throw new Error(`cannot decode signed transaction: ${err.message}`);
  }
  if (!parsed.from) throw new Error("signed transaction sender is unavailable");
  ensureStudentFrom({ from: parsed.from });
  return rpc("eth_sendRawTransaction", params);
}

'''
    s = replace_once(
        s,
        'async function forwardRestrictedPersonalSendTransaction(params) {\n',
        raw_forwarder + 'async function forwardRestrictedPersonalSendTransaction(params) {\n',
        rel,
    )
    write(rel, s)


def patch_compose_and_package() -> None:
    rel = "ots-bridge/package.json"
    s = read(rel)
    s = replace_once(
        s,
        '  "dependencies": {\n    "express": "^4.21.2"\n  }\n',
        '  "dependencies": {\n    "ethers": "6.16.0",\n    "express": "^4.21.2"\n  }\n',
        rel,
    )
    write(rel, s)

    rel = "docker-compose.yml"
    s = read(rel)
    s = replace_once(
        s,
        '      OTS_SEARCH_INTERNAL: "true"\n',
        '      OTS_SEARCH_INTERNAL: "true"\n      CORS_ALLOW_PRIVATE_NETWORKS: "true"\n',
        rel,
    )
    write(rel, s)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--force-branch", action="store_true", help="allow applying outside branch test")
    args = parser.parse_args()

    if not (ROOT / ".git").exists():
        raise SystemExit("Run this script from the root of the cloned Git repository.")
    branch = subprocess.check_output(["git", "branch", "--show-current"], text=True).strip()
    if branch != "test" and not args.force_branch:
        raise SystemExit(f"Current branch is {branch!r}, not 'test'. Checkout test first.")

    patch_html()
    patch_app()
    patch_ots_bridge()
    patch_compose_and_package()

    print("\nRepair applied. Run:")
    print("  git diff --check")
    print("  docker compose build ots-bridge webapp lab-deployer")
    print("  docker compose up -d")
    print("\nIn MetaMask, verify chain ID 1337 and RPC URL http://<VM_HOST_ONLY_IP>:8545.")


if __name__ == "__main__":
    main()
