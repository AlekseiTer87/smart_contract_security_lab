/* eslint-disable no-console */
"use strict";

const fs = require("fs");
const path = require("path");
const solc = require("solc");
const { ethers } = require("ethers");

const RPC_URL = process.env.GETH_RPC_URL || "http://geth:8545";
const SOURCIFY_URL = (process.env.SOURCIFY_URL || "http://sourcify:5555").replace(/\/+$/, "");
const SOURCIFY_REPO_DIR = process.env.SOURCIFY_REPO_DIR || "";
const CHAIN_ID = String(process.env.CHAIN_ID || "1337");
const DEPLOY_FROM = process.env.DEPLOY_FROM || "hidden1";
const WAIT_FUNDS_TARGET_WEI = BigInt(process.env.WAIT_FUNDS_TARGET_WEI || "1000000000000000000");
const WAIT_FUNDS_TIMEOUT_MS = Number.parseInt(process.env.WAIT_FUNDS_TIMEOUT_MS || "180000", 10);
const SOURCIFY_READY_TIMEOUT_MS = Number.parseInt(process.env.SOURCIFY_READY_TIMEOUT_MS || "60000", 10);
const SOURCIFY_VERIFY_TIMEOUT_MS = Number.parseInt(process.env.SOURCIFY_VERIFY_TIMEOUT_MS || "120000", 10);
const SOURCIFY_RETRY_COUNT = Number.parseInt(process.env.SOURCIFY_RETRY_COUNT || "5", 10);
const SOURCIFY_RETRY_DELAY_MS = Number.parseInt(process.env.SOURCIFY_RETRY_DELAY_MS || "4000", 10);

const ACCOUNTS_JSON = process.env.ACCOUNTS_JSON || "/data/lab-accounts/accounts.json";
const DEPLOYMENTS_DIR = process.env.DEPLOYMENTS_DIR || "/data/lab-contracts";
const MANIFEST_FILE = process.env.DEPLOYMENTS_JSON || path.join(DEPLOYMENTS_DIR, "deployments.json");
const ABI_DIR = path.join(DEPLOYMENTS_DIR, "abi");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeAddress(addr) {
  const s = String(addr || "").trim().toLowerCase();
  if (!s) return "";
  return s.startsWith("0x") ? s : `0x${s}`;
}

function ensureDir(pathname) {
  fs.mkdirSync(pathname, { recursive: true });
}

function writeFileEnsured(pathname, contents) {
  ensureDir(path.dirname(pathname));
  fs.writeFileSync(pathname, contents);
}

function readJson(pathname, fallback) {
  try {
    return JSON.parse(fs.readFileSync(pathname, "utf8"));
  } catch {
    return fallback;
  }
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function waitForRpc(provider) {
  const deadline = Date.now() + 60_000;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      await provider.getBlockNumber();
      return;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await sleep(1000);
    }
  }
}

async function waitForSourcify() {
  const deadline = Date.now() + SOURCIFY_READY_TIMEOUT_MS;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const res = await fetchWithTimeout(`${SOURCIFY_URL}/`, {}, 5000);
      if (res.ok || res.status >= 400) return;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await sleep(1000);
    }
  }
}

async function waitForFunds(provider, address) {
  const deadline = Date.now() + WAIT_FUNDS_TIMEOUT_MS;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const bal = await provider.getBalance(address);
    if (bal >= WAIT_FUNDS_TARGET_WEI) return bal;
    if (Date.now() > deadline) {
      throw new Error(`Timeout waiting for funds: ${address} balance=${bal}`);
    }
    await sleep(2000);
  }
}

function readAccounts() {
  const json = readJson(ACCOUNTS_JSON, null);
  if (!json) throw new Error(`Missing accounts file: ${ACCOUNTS_JSON}`);

  const hidden = Array.isArray(json.hidden) ? json.hidden : [];
  const found = hidden.find((h) => String(h?.name) === DEPLOY_FROM) || hidden[0];
  const address = normalizeAddress(found?.address);
  const privateKey = String(found?.privateKey || "");

  if (!address || !privateKey) {
    throw new Error(`Missing hidden account "${DEPLOY_FROM}" in ${ACCOUNTS_JSON}`);
  }

  return { name: String(found?.name || DEPLOY_FROM), address, privateKey, all: json };
}

function compileContract({ sourcePath, name }) {
  const sourceDir = path.dirname(sourcePath);
  const sourceKey = path.basename(sourcePath);
  const mainSource = fs.readFileSync(sourcePath, "utf8");
  const imported = new Map();

  function findImports(importPath) {
    const relPath = path.resolve(sourceDir, importPath);
    try {
      if (importPath.startsWith(".") && fs.existsSync(relPath)) {
        const contents = fs.readFileSync(relPath, "utf8");
        imported.set(importPath, contents);
        imported.set(relPath, contents);
        return { contents };
      }
      const resolved = require.resolve(importPath, { paths: [process.cwd(), sourceDir] });
      const contents = fs.readFileSync(resolved, "utf8");
      imported.set(importPath, contents);
      imported.set(resolved, contents);
      return { contents };
    } catch {
      return { error: `File not found: ${importPath}` };
    }
  }

  const input = {
    language: "Solidity",
    sources: { [sourceKey]: { content: mainSource } },
    settings: {
      optimizer: { enabled: false, runs: 200 },
      evmVersion: "london",
      outputSelection: {
        "*": {
          "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object", "metadata"],
        },
      },
    },
  };

  const output = JSON.parse(solc.compile(JSON.stringify(input), { import: findImports }));
  const errors = Array.isArray(output.errors) ? output.errors : [];
  const fatal = errors.filter((e) => e.severity === "error");
  if (fatal.length > 0) {
    throw new Error(`solc errors:\n${fatal.map((e) => e.formattedMessage || e.message).join("\n")}`);
  }

  const contract = output.contracts?.[sourceKey]?.[name];
  if (!contract) {
    throw new Error(`Missing compiled output for ${sourceKey}:${name}`);
  }

  const metadataStr = contract.metadata;
  const metadata = JSON.parse(metadataStr);
  const files = { "metadata.json": metadataStr, [sourceKey]: mainSource };

  for (const key of Object.keys(metadata.sources || {})) {
    if (files[key]) continue;
    if (imported.has(key)) {
      files[key] = imported.get(key);
      continue;
    }
    const relPath = path.resolve(sourceDir, key);
    if (fs.existsSync(relPath)) {
      files[key] = fs.readFileSync(relPath, "utf8");
      continue;
    }
    const resolved = require.resolve(key, { paths: [process.cwd(), sourceDir] });
    files[key] = fs.readFileSync(resolved, "utf8");
  }

  return {
    abi: contract.abi,
    bytecode: `0x${contract.evm.bytecode.object}`,
    deployedBytecode: `0x${contract.evm.deployedBytecode.object}`,
    files,
  };
}

function ensureDirs() {
  ensureDir(DEPLOYMENTS_DIR);
  ensureDir(ABI_DIR);
}

function loadManifest() {
  return readJson(MANIFEST_FILE, { chainId: CHAIN_ID, contracts: {} });
}

function migrateManifest(manifest) {
  if (!manifest || typeof manifest !== "object") return manifest;
  if (!manifest.contracts || typeof manifest.contracts !== "object") {
    manifest.contracts = {};
  }

  // Backward-compat: rename legacy key "lab1-exchange" -> "token-mint".
  if (manifest.contracts["lab1-exchange"]) {
    if (!manifest.contracts["token-mint"]) {
      manifest.contracts["token-mint"] = {
        ...manifest.contracts["lab1-exchange"],
        name: "TokenMint",
      };
    }
    delete manifest.contracts["lab1-exchange"];
  }

  return manifest;
}

function saveManifest(data) {
  ensureDirs();
  fs.writeFileSync(MANIFEST_FILE, JSON.stringify(data, null, 2));
}

async function resolveConstructorArgs(entry, context) {
  if (typeof entry.getConstructorArgs === "function") {
    const args = await entry.getConstructorArgs(context);
    return Array.isArray(args) ? args : [];
  }
  if (Array.isArray(entry.constructorArgs)) {
    return entry.constructorArgs;
  }
  return [];
}

async function checkRepositoryStatus(address) {
  const addr = normalizeAddress(address);
  const full = `${SOURCIFY_URL}/repository/contracts/full_match/${CHAIN_ID}/${addr}/metadata.json`;
  const partial = `${SOURCIFY_URL}/repository/contracts/partial_match/${CHAIN_ID}/${addr}/metadata.json`;
  try {
    const fullRes = await fetchWithTimeout(full, {}, 10_000);
    if (fullRes.ok) return "perfect";
    const partialRes = await fetchWithTimeout(partial, {}, 10_000);
    if (partialRes.ok) return "partial";
  } catch {
    // ignore
  }
  return null;
}

function writeRepositoryV1({ address, files, txHash }) {
  if (!SOURCIFY_REPO_DIR) return;

  const checksum = ethers.getAddress(address);
  const lower = normalizeAddress(address);
  const variants = new Set([checksum, lower]);

  for (const addr of variants) {
    const base = path.join(
      SOURCIFY_REPO_DIR,
      "contracts",
      "full_match",
      CHAIN_ID,
      addr
    );
    writeFileEnsured(path.join(base, "metadata.json"), files["metadata.json"] || "");
    if (txHash) {
      writeFileEnsured(path.join(base, "creator-tx-hash.txt"), `${txHash}\n`);
    }

    const sourcesDir = path.join(base, "sources");
    for (const [name, contents] of Object.entries(files)) {
      if (name === "metadata.json") continue;
      writeFileEnsured(path.join(sourcesDir, name), contents);
    }
  }
}

async function waitForRepository(address, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const status = await checkRepositoryStatus(address);
    if (status) return status;
    if (Date.now() > deadline) return null;
    await sleep(3000);
  }
}

async function sourcifyVerify(address, files) {
  const res = await fetchWithTimeout(
    `${SOURCIFY_URL}/verify`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address, chain: CHAIN_ID, files }),
    },
    SOURCIFY_VERIFY_TIMEOUT_MS,
  );
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Sourcify non-JSON response (HTTP ${res.status}): ${text.slice(0, 500)}`);
  }
  if (!res.ok) {
    const message = json?.error || json?.message || `HTTP ${res.status}`;
    throw new Error(`Sourcify verify failed (HTTP ${res.status}): ${message}`);
  }
  return json;
}

async function verifyWithRetry(address, files) {
  const existing = await checkRepositoryStatus(address);
  if (existing) return existing;

  for (let i = 1; i <= SOURCIFY_RETRY_COUNT; i += 1) {
    try {
      const res = await sourcifyVerify(address, files);
      return res?.result?.[0]?.status || "unknown";
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      console.warn(`[lab-deployer] sourcify attempt ${i}/${SOURCIFY_RETRY_COUNT} failed: ${msg}`);
      if (msg.includes("already being verified")) {
        const status = await waitForRepository(address, 60_000);
        if (status) return status;
      }
      if (i < SOURCIFY_RETRY_COUNT) {
        await sleep(SOURCIFY_RETRY_DELAY_MS);
      }
    }
  }

  const final = await checkRepositoryStatus(address);
  return final || "failed";
}

function pruneStaleArtifacts(contracts, manifest) {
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
  ensureDirs();

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  await waitForRpc(provider);
  await waitForSourcify();

  const acct = readAccounts();
  const pk = acct.privateKey.startsWith("0x") ? acct.privateKey : `0x${acct.privateKey}`;
  const wallet = new ethers.Wallet(pk, provider);

  console.log(`[lab-deployer] RPC=${RPC_URL} chainId=${CHAIN_ID}`);
  console.log(`[lab-deployer] deploying from ${acct.name}: ${wallet.address}`);

  const bal = await waitForFunds(provider, wallet.address);
  console.log(`[lab-deployer] deployer balance: ${bal} wei`);

  const manifest = migrateManifest(loadManifest());
  manifest.chainId = CHAIN_ID;
  pruneStaleArtifacts(contracts, manifest);

  for (const entry of contracts) {
    const compiled = compileContract(entry);
    const existing = manifest.contracts?.[entry.id];
    let address = existing?.address || "";
    let txHash = existing?.txHash || "";

    if (address) {
      const code = await provider.getCode(address);
      if (code && code !== "0x" && code.toLowerCase() === compiled.deployedBytecode.toLowerCase()) {
        console.log(`[lab-deployer] ${entry.id} already deployed at ${address}`);
      } else {
        address = "";
      }
    }

    const constructorArgs = await resolveConstructorArgs(entry, { provider, accounts: acct.all, manifest });

    if (!address) {
      console.log(`[lab-deployer] deploying ${entry.id}...`);
      const factory = new ethers.ContractFactory(compiled.abi, compiled.bytecode, wallet);
      const deployArgs = [...constructorArgs, { gasLimit: 2_000_000 }];
      const contract = await factory.deploy(...deployArgs);
      const tx = contract.deploymentTransaction();
      txHash = tx.hash;
      console.log(`[lab-deployer] tx: ${txHash}`);
      await contract.waitForDeployment();
      address = await contract.getAddress();
      console.log(`[lab-deployer] deployed ${entry.id} at ${address}`);
    }

    const abiFile = path.join("abi", `${entry.name}.json`);
    writeFileEnsured(path.join(ABI_DIR, `${entry.name}.json`), JSON.stringify(compiled.abi, null, 2));

    // Always materialize sources in the local repository (if mounted) so explorers can read immediately.
    writeRepositoryV1({ address, files: compiled.files, txHash });

    const verified = await verifyWithRetry(address, compiled.files);
    console.log(`[lab-deployer] sourcify: ${verified}`);

    const contractInstance = new ethers.Contract(address, compiled.abi, provider);
    if (typeof entry.postDeploy === "function") {
      await entry.postDeploy({
        provider,
        contract: contractInstance,
        accounts: acct.all,
        manifest,
        deployer: wallet,
      });
    }

    manifest.contracts[entry.id] = {
      name: entry.name,
      address,
      txHash,
      deployer: wallet.address,
      verified,
      abiFile,
      constructorArgs,
      updatedAt: new Date().toISOString(),
    };
  }

  saveManifest(manifest);
  console.log(`[lab-deployer] manifest written to ${MANIFEST_FILE}`);
}

module.exports = { runDeployment };
