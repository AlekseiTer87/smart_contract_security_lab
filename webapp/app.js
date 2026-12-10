/* global ethers */
"use strict";

const CONTRACT_IDS = {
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

const $ = (id) => document.getElementById(id);
const logEl = () => $("log");

function getExpectedChainId() {
  const raw = state.config?.chainId;
  const n = Number.parseInt(String(raw || ""), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toHexChainId(n) {
  return `0x${n.toString(16)}`;
}

function isExpectedChain(chainId) {
  const expected = getExpectedChainId();
  if (!expected) return true;
  return Number(chainId) === expected;
}

function log(msg) {
  const el = logEl();
  const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
  el.textContent = `${line}\n${el.textContent}`;
}

function withThousands(valueStr) {
  return valueStr.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatDecimalString(raw, maxDecimals = 3) {
  const src = String(raw || "0");
  const neg = src.startsWith("-");
  const unsigned = neg ? src.slice(1) : src;
  const parts = unsigned.split(".");
  const intPart = withThousands((parts[0] || "0").replace(/^0+(?=\d)/, "") || "0");
  const fracRaw = parts[1] || "";
  const frac = fracRaw.slice(0, maxDecimals).replace(/0+$/, "");
  return `${neg ? "-" : ""}${intPart}${frac ? `.${frac}` : ""}`;
}

function formatUnitsShort(value, decimals = 18, suffix = "") {
  try {
    const formatted = formatDecimalString(ethers.formatUnits(value, decimals), 3);
    return suffix ? `${formatted} ${suffix}` : formatted;
  } catch {
    return "-";
  }
}

function formatInt(value, suffix = "") {
  try {
    const out = withThousands(String(value));
    return suffix ? `${out} ${suffix}` : out;
  } catch {
    return "-";
  }
}

function setStatus(text) {
  $("connStatus").title = text;
  $("walletInfo").textContent = text;
}

function isUserRejectedError(err) {
  if (!err) return false;
  if (err.code === "ACTION_REJECTED" || err.code === 4001) return true;
  if (err.error && (err.error.code === 4001 || err.error.code === "ACTION_REJECTED")) return true;
  const msg = String(err.message || "").toLowerCase();
  if (msg.includes("user denied") || msg.includes("user rejected") || msg.includes("rejected")) return true;
  return false;
}

function uiErrorMessage(err) {
  if (isUserRejectedError(err)) return "Отмена";
  if (err && err.code === "CALL_EXCEPTION") {
    return "Операция отклонена контрактом. Проверьте баланс и лимиты.";
  }
  const msg = String(err?.message || "").toLowerCase();
  if (msg.includes("missing revert data")) {
    return "Операция отклонена контрактом. Проверьте баланс и лимиты.";
  }
  return err && err.message ? err.message : "Ошибка";
}

function updateConnectionStatus(balanceWei) {
  const dot = $("connStatus");
  if (!state.account || !state.chainId) {
    dot.className = "status-dot disconnected";
    setStatus("Not connected");
    return;
  }
  const isOk = isExpectedChain(state.chainId);
  dot.className = isOk ? "status-dot connected" : "status-dot disconnected";
  const shortAddr = `${state.account.slice(0, 6)}...${state.account.slice(-4)}`;
  const balText = balanceWei != null ? formatUnitsShort(balanceWei, 18, "ETH") : "-";
  const chainText = isOk ? `c${state.chainId}` : `c${state.chainId} !`;
  setStatus(`${chainText} | ${shortAddr} | ${balText}`);
}

async function loadConfig() {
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

function renderAddresses() {
  // Addresses are intentionally hidden in the UI.
}

async function connectWallet() {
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

function contractFor(id, withSigner = false) {
  const entry = state.config?.contracts?.[id];
  const abi = state.abis[id];
  if (!entry || !abi) return null;
  if (!isExpectedChain(state.chainId)) return null;
  const runner = withSigner ? state.signer : state.provider;
  if (!runner) return null;
  return new ethers.Contract(entry.address, abi, runner);
}

function formatEth(value) {
  return formatUnitsShort(value, 18, "ETH");
}

async function refreshLucky() {
  const c = contractFor(CONTRACT_IDS.lucky);
  if (!c) return;
  const fee = await c.ENTRY_FEE();
  const prize = await c.PRIZE();
  $("luckyFee").textContent = formatEth(fee);
  $("luckyPrize").textContent = formatEth(prize);
}

async function refreshTokenMint() {
  const c = contractFor(CONTRACT_IDS.token);
  if (!c) return;
  const rate = await c.EXCHANGE_RATE();
  $("tokenRate").textContent = `1 ETH -> ${formatInt(rate)} LAB1`;
  if (state.account) {
    const bal = await c.balanceOf(state.account);
    $("tokenBalance").textContent = formatUnitsShort(bal, 18, "LAB1");
  }
}

async function refreshTruncation() {
  const c = contractFor(CONTRACT_IDS.trunc);
  if (!c) return;
  const price = await c.PRICE();
  const max = await c.MAX_PER_TX();
  state.truncPrice = price;
  state.truncMax = max;
  $("truncPrice").textContent = formatEth(price);
  $("truncMax").textContent = formatInt(max, "credits");
  if (state.account) {
    const credits = await c.credits(state.account);
    state.truncCredits = credits;
    $("truncCredits").textContent = formatInt(credits, "credits");
  }
}

async function refreshReentrancy() {
  const c = contractFor(CONTRACT_IDS.reent);
  if (!c) return;
  const total = await c.totalLiquidity();
  $("reentLiquidity").textContent = formatEth(total);
  if (state.account) {
    const bal = await c.balances(state.account);
    $("reentBalance").textContent = formatEth(bal);
  }
}

async function refreshMarket() {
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

function labRpcUrl() {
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

function initWalletListeners() {
  if (!window.ethereum || window.__labListenersBound) return;
  window.__labListenersBound = true;

  window.ethereum.on("chainChanged", async (hexChainId) => {
    state.chainId = Number.parseInt(String(hexChainId), 16);
    if (state.account) {
      state.provider = new ethers.BrowserProvider(window.ethereum);
      try {
        state.signer = await state.provider.getSigner();
      } catch {
        state.signer = null;
      }
    }
    updateConnectionStatus();
    await refreshAllSafe();
  });

  window.ethereum.on("accountsChanged", async (accounts) => {
    state.account = Array.isArray(accounts) && accounts[0] ? accounts[0] : null;
    if (state.account) {
      state.provider = new ethers.BrowserProvider(window.ethereum);
      try {
        state.signer = await state.provider.getSigner();
      } catch {
        state.signer = null;
      }
    } else {
      state.signer = null;
    }
    if (!state.provider || !state.account) {
      updateConnectionStatus();
      return;
    }
    try {
      const bal = await state.provider.getBalance(state.account);
      updateConnectionStatus(bal);
      await refreshAllSafe();
    } catch {
      updateConnectionStatus();
    }
  });
}

async function syncConfigLoop() {
  try {
    const changed = await loadConfig();
    if (changed) {
      log("Contract config updated from deployment storage.");
      if (state.provider) await refreshAllSafe();
    }
  } catch (err) {
    $("loadStatus").textContent = `Waiting for deployment data: ${err.message}`;
  }
}

async function handleLuckyPlay() {
  const c = contractFor(CONTRACT_IDS.lucky, true);
  const fee = await c.ENTRY_FEE();
  const tx = await c.play({ value: fee });
  log(`LotteryDesk.play tx: ${tx.hash}`);
  await tx.wait();
  await refreshLucky();
}

async function handleTokenBuy() {
  const c = contractFor(CONTRACT_IDS.token, true);
  const val = $("tokenBuyValue").value || "0.1";
  const tx = await c.buyTokens({ value: ethers.parseEther(val) });
  log(`TokenExchange.buyTokens tx: ${tx.hash}`);
  await tx.wait();
  await refreshTokenMint();
}

async function updateTruncCost() {
  const c = contractFor(CONTRACT_IDS.trunc);
  if (!c) return;
  const amount = Number($("truncAmount").value || 0);
  if (!Number.isFinite(amount)) return;
  const price = state.truncPrice || (await c.PRICE());
  const max = state.truncMax || (await c.MAX_PER_TX());
  const maxNum = Number(max);
  const buyBtn = $("truncBuy");
  if (amount <= 0 || amount > maxNum) {
    $("truncCost").textContent = `max ${formatInt(max)}`;
    buyBtn.disabled = true;
    return;
  }
  const cost = BigInt(amount) * BigInt(price);
  $("truncCost").textContent = formatEth(cost);
  buyBtn.disabled = false;
}

async function handleTruncBuy() {
  const c = contractFor(CONTRACT_IDS.trunc, true);
  const amount = $("truncAmount").value || "0";
  const price = await c.PRICE();
  const max = await c.MAX_PER_TX();
  if (Number(amount) <= 0 || Number(amount) > Number(max)) {
    alert(`Amount must be between 1 and ${max.toString()}`);
    return;
  }
  const cost = BigInt(amount) * BigInt(price);
  const tx = await c.buy(amount, { value: cost });
  log(`CreditVault.buy tx: ${tx.hash}`);
  await tx.wait();
  await refreshTruncation();
}

async function handleTruncRedeem() {
  const c = contractFor(CONTRACT_IDS.trunc, true);
  const amountRaw = $("truncRedeemAmount").value || "0";
  const amountNum = Number(amountRaw);
  if (!Number.isInteger(amountNum) || amountNum <= 0) {
    alert("Введите целое количество кредитов больше 0");
    return;
  }
  const onchainCredits = state.truncCredits ?? (await c.credits(state.account));
  if (BigInt(amountNum) > onchainCredits) {
    alert(`Недостаточно кредитов. Доступно: ${formatInt(onchainCredits, "credits")}`);
    return;
  }
  const tx = await c.redeem(amountRaw);
  log(`CreditVault.redeem tx: ${tx.hash}`);
  await tx.wait();
  await refreshTruncation();
}

async function handleReentDeposit() {
  const c = contractFor(CONTRACT_IDS.reent, true);
  const val = $("reentDepositValue").value || "1";
  const tx = await c.deposit({ value: ethers.parseEther(val) });
  log(`LiquidityPool.deposit tx: ${tx.hash}`);
  await tx.wait();
  await refreshReentrancy();
}

async function handleReentWithdraw() {
  const c = contractFor(CONTRACT_IDS.reent, true);
  const val = $("reentWithdrawValue").value || "1";
  const tx = await c.withdraw(ethers.parseEther(val));
  log(`LiquidityPool.withdraw tx: ${tx.hash}`);
  await tx.wait();
  await refreshReentrancy();
}

async function handleMarketSwap() {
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

function initTabs() {
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tabpane").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      const id = btn.dataset.tab;
      document.getElementById(`tab-${id}`).classList.add("active");
    });
  });
}

function initEvents() {
  $("connectBtn").addEventListener("click", () => connectWallet().catch((e) => alert(uiErrorMessage(e))));
  $("luckyPlay").addEventListener("click", () => handleLuckyPlay().catch((e) => alert(uiErrorMessage(e))));
  $("tokenBuy").addEventListener("click", () => handleTokenBuy().catch((e) => alert(uiErrorMessage(e))));
  $("truncAmount").addEventListener("input", () => updateTruncCost().catch(() => {}));
  $("truncBuy").addEventListener("click", () => handleTruncBuy().catch((e) => alert(uiErrorMessage(e))));
  $("truncRedeem").addEventListener("click", () => handleTruncRedeem().catch((e) => alert(uiErrorMessage(e))));
  $("reentDeposit").addEventListener("click", () => handleReentDeposit().catch((e) => alert(uiErrorMessage(e))));
  $("reentWithdraw").addEventListener("click", () => handleReentWithdraw().catch((e) => alert(uiErrorMessage(e))));
  $("marketEthAmount").addEventListener("input", updateMarketQuote);
  $("marketSwap").addEventListener("click", () => handleMarketSwap().catch((e) => alert(uiErrorMessage(e))));
  $("partnerAddress").addEventListener("input", () => refreshPartnerRewards().catch(() => {}));
  $("partnerGrant").addEventListener("click", () => handlePartnerGrant().catch((e) => alert(uiErrorMessage(e))));
  $("partnerClaim").addEventListener("click", () => handlePartnerClaim().catch((e) => alert(uiErrorMessage(e))));
  document.querySelectorAll(".num-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.target;
      const dir = Number(btn.dataset.dir || 0);
      const explicitStep = btn.dataset.step;
      const input = $(targetId);
      if (!input || !dir) return;
      const step = Number(explicitStep || input.step || "1");
      const current = Number(input.value || "0");
      const next = Math.max(0, current + dir * step);
      input.value = Number.isInteger(step) ? String(Math.round(next)) : String(Number(next.toFixed(4)));
      if (targetId === "truncAmount") {
        updateTruncCost().catch(() => {});
      }
    });
  });
}

async function main() {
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
}

main().catch((e) => {
  $("loadStatus").textContent = `App init failed: ${e.message}`;
});
