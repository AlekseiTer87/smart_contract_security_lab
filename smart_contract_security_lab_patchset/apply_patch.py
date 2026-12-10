#!/usr/bin/env python3
"""Apply the Smart Contract Security Lab scenario replacement on branch test."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

ROOT = Path.cwd()
PATCHSET = Path(__file__).resolve().parent
PAYLOAD = PATCHSET / "payload"


def run_git(*args: str) -> str:
    result = subprocess.run(
        ["git", *args], cwd=ROOT, check=True, text=True,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    return result.stdout.strip()


def read(rel: str) -> str:
    path = ROOT / rel
    if not path.is_file():
        raise RuntimeError(f"Required repository file is missing: {rel}")
    return path.read_text(encoding="utf-8")


def write(rel: str, content: str) -> None:
    path = ROOT / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    print(f"updated {rel}")


def replace_once(content: str, old: str, new: str, rel: str) -> str:
    count = content.count(old)
    if count != 1:
        raise RuntimeError(
            f"Expected exactly one patch anchor in {rel}, found {count}: {old[:100]!r}"
        )
    return content.replace(old, new, 1)


def replace_between(content: str, start: str, end: str, replacement: str, rel: str) -> str:
    start_at = content.find(start)
    if start_at < 0 or content.find(start, start_at + len(start)) >= 0:
        raise RuntimeError(f"Could not uniquely locate start marker in {rel}: {start!r}")
    end_at = content.find(end, start_at + len(start))
    if end_at < 0:
        raise RuntimeError(f"Could not locate end marker in {rel}: {end!r}")
    return content[:start_at] + replacement + content[end_at:]


def copy_payload() -> None:
    for source in PAYLOAD.rglob("*"):
        if source.is_dir() or "__pycache__" in source.parts or source.suffix == ".pyc":
            continue
        rel = source.relative_to(PAYLOAD)
        target = ROOT / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        print(f"installed {rel.as_posix()}")


def patch_compose() -> None:
    rel = "docker-compose.yml"
    s = read(rel)
    s = replace_once(
        s,
        '''      sourcify:
        condition: service_started
    volumes:
      - geth-data:/data
      - sourcify-data:/sourcify-data''',
        '''      sourcify:
        condition: service_started
      prefund:
        condition: service_completed_successfully
    volumes:
      - geth-data:/data
      - sourcify-data:/sourcify-data''',
        rel,
    )
    s = replace_once(
        s,
        "  webapp:\n",
        '''  oracle-feeder:
    build:
      context: ./oracle-feeder
    depends_on:
      lab-deployer:
        condition: service_completed_successfully
    volumes:
      - geth-data:/data:ro
    environment:
      GETH_RPC_URL: http://geth:8545
      CHAIN_ID: 1337
      FEEDER_INTERVAL_SECONDS: 15
    restart: unless-stopped

  webapp:
''',
        rel,
    )
    write(rel, s)


def patch_deploy_core() -> None:
    rel = "lab-contracts/deployer/deploy-core.js"
    s = read(rel)
    s = replace_once(
        s,
        "async function runDeployment(contracts) {\n  ensureDirs();",
        '''function pruneStaleArtifacts(contracts, manifest) {
  const activeIds = new Set(contracts.map((entry) => entry.id));
  const activeAbis = new Set(contracts.map((entry) => `${entry.name}.json`));

  for (const id of Object.keys(manifest.contracts || {})) {
    if (!activeIds.has(id)) delete manifest.contracts[id];
  }

  for (const file of fs.readdirSync(ABI_DIR)) {
    if (file.endsWith(".json") && !activeAbis.has(file)) {
      fs.unlinkSync(path.join(ABI_DIR, file));
      console.log(`[lab-deployer] removed stale ABI: ${file}`);
    }
  }
}

async function runDeployment(contracts) {
  ensureDirs();''',
        rel,
    )
    s = replace_once(
        s,
        "  const manifest = migrateManifest(loadManifest());\n\n  for (const entry of contracts) {",
        "  const manifest = migrateManifest(loadManifest());\n  manifest.chainId = CHAIN_ID;\n  pruneStaleArtifacts(contracts, manifest);\n\n  for (const entry of contracts) {",
        rel,
    )
    s = replace_once(
        s,
        "      await entry.postDeploy({ provider, contract: contractInstance, accounts: acct.all });",
        '''      await entry.postDeploy({
        provider,
        contract: contractInstance,
        accounts: acct.all,
        manifest,
        deployer: wallet,
      });''',
        rel,
    )
    write(rel, s)


def patch_app() -> None:
    rel = "webapp/app.js"
    s = read(rel)
    s = replace_between(
        s,
        "const CONTRACT_IDS = {",
        "const $ =",
        '''const CONTRACT_IDS = {
  lucky: "lucky-six",
  token: "token-mint",
  trunc: "truncation-vault",
  reent: "reentrancy-pool",
  labUsd: "lab-usd",
  priceOracle: "price-oracle",
  tokenSwap: "token-swap",
  partnerRewards: "partner-rewards",
};

const state = {
  provider: null,
  signer: null,
  account: null,
  chainId: null,
  config: null,
  abis: {},
  configRaw: "",
  truncPrice: null,
  truncMax: null,
  truncCredits: null,
  marketPrice: 0n,
  marketUpdatedAt: 0n,
  marketMaxAge: 45n,
  marketReserve: 0n,
  marketFresh: false,
};

''',
        rel,
    )

    new_refreshers = '''async function refreshMarket() {
  const oracle = contractFor(CONTRACT_IDS.priceOracle);
  const swap = contractFor(CONTRACT_IDS.tokenSwap);
  const token = contractFor(CONTRACT_IDS.labUsd);
  if (!oracle || !swap || !token) {
    $("marketStatus").textContent = "Market data unavailable";
    $("marketSwap").disabled = true;
    return;
  }

  const swapAddress = state.config.contracts[CONTRACT_IDS.tokenSwap].address;
  const [price, updatedAt, maxAge, reserve] = await Promise.all([
    oracle.currentPrice(),
    oracle.lastUpdated(),
    swap.maxPriceAge(),
    token.balanceOf(swapAddress),
  ]);

  state.marketPrice = BigInt(price);
  state.marketUpdatedAt = BigInt(updatedAt);
  state.marketMaxAge = BigInt(maxAge);
  state.marketReserve = BigInt(reserve);

  const now = BigInt(Math.floor(Date.now() / 1000));
  state.marketFresh = state.marketUpdatedAt > 0n
    && now >= state.marketUpdatedAt
    && now - state.marketUpdatedAt <= state.marketMaxAge;

  $("marketPrice").textContent = "$" + (Number(state.marketPrice) / 100000000).toFixed(2);
  $("marketUpdated").textContent = state.marketUpdatedAt > 0n
    ? new Date(Number(state.marketUpdatedAt) * 1000).toLocaleString()
    : "-";
  $("marketStatus").textContent = state.marketFresh
    ? "Available"
    : "Unavailable: market data is outdated";
  $("marketReserve").textContent = formatUnitsShort(state.marketReserve, 18, "LUSD");

  if (state.account) {
    const balance = await token.balanceOf(state.account);
    $("marketUserBalance").textContent = formatUnitsShort(balance, 18, "LUSD");
  } else {
    $("marketUserBalance").textContent = "Connect wallet";
  }

  updateMarketQuote();
}

function updateMarketQuote() {
  const amountText = String($("marketEthAmount").value || "").trim();
  const button = $("marketSwap");
  if (!amountText || !state.marketFresh || state.marketPrice <= 0n) {
    $("marketQuote").textContent = "-";
    button.disabled = true;
    return;
  }

  let amountIn;
  try {
    amountIn = ethers.parseEther(amountText);
  } catch {
    $("marketQuote").textContent = "-";
    button.disabled = true;
    return;
  }

  if (amountIn <= 0n) {
    $("marketQuote").textContent = "-";
    button.disabled = true;
    return;
  }

  const amountOut = amountIn * state.marketPrice / 100000000n;
  $("marketQuote").textContent = formatUnitsShort(amountOut, 18, "LUSD");
  button.disabled = !state.account || !state.signer || amountOut <= 0n || amountOut > state.marketReserve;
}

async function refreshPartnerRewards() {
  const rewards = contractFor(CONTRACT_IDS.partnerRewards);
  if (!rewards) return;

  const total = await rewards.totalPendingRewards();
  $("partnerTotalPending").textContent = formatEth(total);

  if (state.account) {
    const mine = await rewards.pendingRewards(state.account);
    $("partnerAccountPending").textContent = formatEth(mine);
  } else {
    $("partnerAccountPending").textContent = "Connect wallet";
  }

  const selected = String($("partnerAddress").value || "").trim();
  if (selected && ethers.isAddress(selected)) {
    const value = await rewards.pendingRewards(selected);
    $("partnerSelectedPending").textContent = formatEth(value);
  } else {
    $("partnerSelectedPending").textContent = "-";
  }
}

async function refreshAll() {
  await Promise.all([
    refreshLucky(),
    refreshTokenMint(),
    refreshTruncation(),
    refreshReentrancy(),
    refreshMarket(),
    refreshPartnerRewards(),
  ]);
}

async function refreshAllSafe() {
  const jobs = [
    ["lucky", refreshLucky],
    ["token", refreshTokenMint],
    ["trunc", refreshTruncation],
    ["reent", refreshReentrancy],
    ["market", refreshMarket],
    ["partner-rewards", refreshPartnerRewards],
  ];
  await Promise.all(
    jobs.map(async ([name, fn]) => {
      try {
        await fn();
      } catch (err) {
        log(`refresh ${name} skipped: ${err.message}`);
      }
    })
  );
}

'''
    s = replace_between(
        s,
        "async function refreshTxOrigin() {",
        "function labRpcUrl() {",
        new_refreshers,
        rel,
    )
    s = replace_between(
        s,
        "async function handleTxOriginTrick() {",
        "function initTabs() {",
        '''async function handleMarketSwap() {
  if (!state.marketFresh) throw new Error("Market data is not available");
  const amountText = String($("marketEthAmount").value || "").trim();
  const amountIn = ethers.parseEther(amountText);
  if (amountIn <= 0n) throw new Error("Enter an ETH amount greater than zero");

  const expectedOut = amountIn * state.marketPrice / 100000000n;
  const minAmountOut = expectedOut * 995n / 1000n;
  const deadline = Math.floor(Date.now() / 1000) + 300;
  const swap = contractFor(CONTRACT_IDS.tokenSwap, true);
  if (!swap) throw new Error("Connect the lab wallet first");

  const tx = await swap.swap(minAmountOut, deadline, { value: amountIn });
  log(`MarketSwap.swap tx: ${tx.hash}`);
  await tx.wait();
  await refreshMarket();
}

async function handlePartnerGrant() {
  const rewards = contractFor(CONTRACT_IDS.partnerRewards, true);
  if (!rewards || !state.account) throw new Error("Connect the lab wallet first");

  const partner = String($("partnerAddress").value || "").trim();
  if (!ethers.isAddress(partner)) throw new Error("Enter a valid partner address");

  const amount = ethers.parseEther(String($("partnerAmount").value || "0"));
  if (amount <= 0n) throw new Error("Enter a reward greater than zero");

  const tx = await rewards.accrueReward(partner, { value: amount });
  log(`PartnerRewards.accrueReward tx: ${tx.hash}`);
  await tx.wait();
  await refreshPartnerRewards();
}

async function handlePartnerClaim() {
  const rewards = contractFor(CONTRACT_IDS.partnerRewards, true);
  if (!rewards || !state.account) throw new Error("Connect the lab wallet first");

  const tx = await rewards.claimReward();
  log(`PartnerRewards.claimReward tx: ${tx.hash}`);
  await tx.wait();
  await refreshPartnerRewards();
}

''',
        rel,
    )
    s = replace_once(
        s,
        '''  $("txOriginTrick").addEventListener("click", () => handleTxOriginTrick().catch((e) => alert(uiErrorMessage(e))));
  $("txOriginCollect").addEventListener("click", () => handleTxOriginCollect().catch((e) => alert(uiErrorMessage(e))));
  $("delegateDrain").addEventListener("click", () => handleDelegateDrain().catch((e) => alert(uiErrorMessage(e))));''',
        '''  $("marketEthAmount").addEventListener("input", updateMarketQuote);
  $("marketSwap").addEventListener("click", () => handleMarketSwap().catch((e) => alert(uiErrorMessage(e))));
  $("partnerAddress").addEventListener("input", () => refreshPartnerRewards().catch(() => {}));
  $("partnerGrant").addEventListener("click", () => handlePartnerGrant().catch((e) => alert(uiErrorMessage(e))));
  $("partnerClaim").addEventListener("click", () => handlePartnerClaim().catch((e) => alert(uiErrorMessage(e))));''',
        rel,
    )
    s = replace_once(
        s,
        '''async function main() {
  initTabs();
  initEvents();
  initWalletListeners();
  await syncConfigLoop();
  setInterval(() => {
    syncConfigLoop().catch(() => {});
  }, 5000);
}''',
        '''async function main() {
  initTabs();
  initEvents();
  initWalletListeners();

  state.provider = new ethers.JsonRpcProvider(labRpcUrl(), 1337);
  state.chainId = 1337;

  await syncConfigLoop();
  await refreshAllSafe();

  setInterval(() => {
    syncConfigLoop().catch(() => {});
  }, 5000);
  setInterval(() => {
    refreshAllSafe().catch(() => {});
  }, 5000);
}''',
        rel,
    )

    forbidden = (
        "tx-origin-auth", "tx-origin-phishing", "unsafe-delegatecall-wallet",
        "delegatecall-payload", "handleTxOrigin", "handleDelegateDrain",
        "txOriginTrick", "delegateDrain",
    )
    for marker in forbidden:
        if marker in s:
            raise RuntimeError(f"Old scenario reference remains in {rel}: {marker}")

    write(rel, s)


def patch_shell_sync() -> None:
    rel = "webapp/entrypoint.sh"
    s = read(rel)
    s = replace_once(
        s,
        '''    mkdir -p "$DST/abi"
    cp -f "$SRC/deployments.json" "$DST/deployments.json"''',
        '''    mkdir -p "$DST/abi"
    find "$DST/abi" -maxdepth 1 -type f -name '*.json' -delete
    cp -f "$SRC/deployments.json" "$DST/deployments.json"''',
        rel,
    )
    write(rel, s)

    rel = "webapp/sync-data.sh"
    s = read(rel)
    s = replace_once(
        s,
        'mkdir -p "$ROOT_DIR/data/abi"\n\ndocker cp',
        'mkdir -p "$ROOT_DIR/data/abi"\nrm -f "$ROOT_DIR/data/abi/"*.json\n\ndocker cp',
        rel,
    )
    write(rel, s)


def prune_checked_in_manifest_and_abis() -> None:
    rel = "webapp/data/deployments.json"
    manifest = json.loads(read(rel))
    keep = {"lucky-six", "token-mint", "truncation-vault", "reentrancy-pool"}
    contracts = manifest.get("contracts", {})
    manifest["contracts"] = {key: value for key, value in contracts.items() if key in keep}
    write(rel, json.dumps(manifest, indent=2) + "\n")

    stale_abis = (
        "DelegatecallPayload.json",
        "TxOriginAuthWallet.json",
        "TxOriginPhishing.json",
        "UnsafeDelegatecallWallet.json",
    )
    for name in stale_abis:
        path = ROOT / "webapp" / "data" / "abi" / name
        if path.exists():
            path.unlink()
            print(f"removed webapp/data/abi/{name}")


def remove_obsolete_scenarios() -> None:
    files = (
        "lab-contracts/contracts/TxOriginAuth.sol",
        "lab-contracts/contracts/UnsafeDelegatecall.sol",
        "lab-contracts/deployer/deploy-tx-origin-auth.js",
        "lab-contracts/deployer/deploy-tx-origin-attack.js",
        "lab-contracts/deployer/deploy-unsafe-delegatecall-wallet.js",
        "lab-contracts/deployer/deploy-delegatecall-payload.js",
    )
    for rel in files:
        path = ROOT / rel
        if path.exists():
            path.unlink()
            print(f"removed {rel}")

    # This directory is a stale one-off repair package for the removed exercises.
    legacy_repair = ROOT / "scl_repair_update"
    if legacy_repair.exists():
        shutil.rmtree(legacy_repair)
        print("removed obsolete scl_repair_update/")


def main() -> None:
    if not (ROOT / ".git").exists():
        raise RuntimeError("Run this script from the root of a Git checkout.")
    branch = run_git("branch", "--show-current")
    if branch != "test":
        raise RuntimeError(f"Expected branch 'test', found {branch!r}; no files changed.")
    tracked_changes = run_git("status", "--porcelain", "--untracked-files=no")
    if tracked_changes:
        raise RuntimeError(
            "Tracked files have local changes. Commit or stash them before applying this patch."
        )

    print(f"Applying patch in {ROOT} on branch {branch}.")
    copy_payload()
    patch_compose()
    patch_deploy_core()
    patch_app()
    patch_shell_sync()
    prune_checked_in_manifest_and_abis()
    remove_obsolete_scenarios()

    print("\nPatch applied. Review with: git diff --check && git status --short")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        raise SystemExit(f"Patch not completed: {exc}")
