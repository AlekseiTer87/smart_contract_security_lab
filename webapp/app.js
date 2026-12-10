/* global ethers */
"use strict";

const CONTRACT_IDS = {
  lucky: "lucky-six",
  token: "token-mint",
  trunc: "truncation-vault",
  reent: "reentrancy-pool",
  txOriginWallet: "tx-origin-auth",
  txOriginPhishing: "tx-origin-phishing",
  delegateWallet: "unsafe-delegatecall-wallet",
  delegatePayload: "delegatecall-payload",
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
  if (raw === state.configRaw && state.config) {
    return false;
  }
  const parsed = JSON.parse(raw);
  const nextAbis = {};
  for (const id of Object.values(CONTRACT_IDS)) {
    const entry = parsed.contracts?.[id];
    if (!entry) continue;
    const abiPath = `./data/${entry.abiFile}`;
    const abiRes = await fetch(abiPath, { cache: "no-store" });
    if (!abiRes.ok) throw new Error(`ABI not found: ${abiPath}`);
    nextAbis[id] = await abiRes.json();
  }

  state.configRaw = raw;
  state.config = parsed;
  state.abis = nextAbis;
  renderAddresses();
  $("loadStatus").textContent = "Contract data loaded.";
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
  const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
  const provider = new ethers.BrowserProvider(window.ethereum);
  const signer = await provider.getSigner();
  const network = await provider.getNetwork();

  state.provider = provider;
  state.signer = signer;
  state.account = accounts[0];
  state.chainId = Number(network.chainId);
  if (!isExpectedChain(state.chainId)) {
    const expected = getExpectedChainId();
    throw new Error(`Wrong network in MetaMask. Expected chain ${expected}, got ${state.chainId}`);
  }
  const bal = await state.provider.getBalance(state.account);
  updateConnectionStatus(bal);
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

async function refreshTxOrigin() {
  const wallet = contractFor(CONTRACT_IDS.txOriginWallet);
  const phishing = contractFor(CONTRACT_IDS.txOriginPhishing);
  if (!wallet || !phishing) return;
  const [walletBalance, capturedBalance, owner] = await Promise.all([
    state.provider.getBalance(state.config.contracts[CONTRACT_IDS.txOriginWallet].address),
    state.provider.getBalance(state.config.contracts[CONTRACT_IDS.txOriginPhishing].address),
    wallet.owner(),
  ]);
  $("txOriginWalletBalance").textContent = formatEth(walletBalance);
  $("txOriginCapturedBalance").textContent = formatEth(capturedBalance);
  $("txOriginOwner").textContent = owner;
}

async function refreshDelegatecall() {
  const wallet = contractFor(CONTRACT_IDS.delegateWallet);
  if (!wallet) return;
  const [balance, owner] = await Promise.all([
    state.provider.getBalance(state.config.contracts[CONTRACT_IDS.delegateWallet].address),
    wallet.owner(),
  ]);
  $("delegateWalletBalance").textContent = formatEth(balance);
  $("delegateWalletOwner").textContent = owner;
  $("delegatePayloadAddress").textContent = state.config.contracts[CONTRACT_IDS.delegatePayload]?.address || "-";
}

async function refreshAll() {
  await Promise.all([refreshLucky(), refreshTokenMint(), refreshTruncation(), refreshReentrancy(), refreshTxOrigin(), refreshDelegatecall()]);
}

async function refreshAllSafe() {
  const jobs = [
    ["lucky", refreshLucky],
    ["token", refreshTokenMint],
    ["trunc", refreshTruncation],
    ["reent", refreshReentrancy],
    ["tx-origin", refreshTxOrigin],
    ["delegatecall", refreshDelegatecall],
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
        params: [
          {
            chainId: targetHex,
            chainName: "Local Eth Lab",
            rpcUrls: [`http://${window.location.hostname}:8545`],
            nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
            blockExplorerUrls: [`http://${window.location.hostname}:5100`],
          },
        ],
      });
      return;
    }
    throw err;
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

async function handleTxOriginTrick() {
  const c = contractFor(CONTRACT_IDS.txOriginPhishing, true);
  if (!c) throw new Error("TxOrigin contracts are not deployed");
  const tx = await c.trick({ gasLimit: 300000 });
  log(`TxOriginPhishing.trick tx: ${tx.hash}`);
  await tx.wait();
  await refreshTxOrigin();
}

async function handleTxOriginCollect() {
  const c = contractFor(CONTRACT_IDS.txOriginPhishing, true);
  if (!c || !state.account) throw new Error("Connect the student wallet first");
  const tx = await c.collect(state.account, { gasLimit: 200000 });
  log(`TxOriginPhishing.collect tx: ${tx.hash}`);
  await tx.wait();
  await refreshTxOrigin();
}

async function handleDelegateDrain() {
  const wallet = contractFor(CONTRACT_IDS.delegateWallet, true);
  const payload = contractFor(CONTRACT_IDS.delegatePayload);
  if (!wallet || !payload || !state.account) throw new Error("Delegatecall contracts are not deployed or wallet is disconnected");
  const data = payload.interface.encodeFunctionData("drain", [state.account]);
  const tx = await wallet.execute(await payload.getAddress(), data, { gasLimit: 300000 });
  log(`UnsafeDelegatecallWallet.execute(drain) tx: ${tx.hash}`);
  await tx.wait();
  await refreshDelegatecall();
}

async function handleDelegateOverwriteOwner() {
  const wallet = contractFor(CONTRACT_IDS.delegateWallet, true);
  const payload = contractFor(CONTRACT_IDS.delegatePayload);
  if (!wallet || !payload) throw new Error("Delegatecall contracts are not deployed");
  const newOwner = ethers.getAddress($("delegateNewOwner").value.trim());
  const data = payload.interface.encodeFunctionData("overwriteOwner", [newOwner]);
  const tx = await wallet.execute(await payload.getAddress(), data, { gasLimit: 300000 });
  log(`UnsafeDelegatecallWallet.execute(overwriteOwner) tx: ${tx.hash}`);
  await tx.wait();
  await refreshDelegatecall();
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
  $("txOriginTrick").addEventListener("click", () => handleTxOriginTrick().catch((e) => alert(uiErrorMessage(e))));
  $("txOriginCollect").addEventListener("click", () => handleTxOriginCollect().catch((e) => alert(uiErrorMessage(e))));
  $("delegateDrain").addEventListener("click", () => handleDelegateDrain().catch((e) => alert(uiErrorMessage(e))));
  $("delegateOverwriteOwner").addEventListener("click", () => handleDelegateOverwriteOwner().catch((e) => alert(uiErrorMessage(e))));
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
  await syncConfigLoop();
  setInterval(() => {
    syncConfigLoop().catch(() => {});
  }, 5000);
}

main().catch((e) => {
  $("loadStatus").textContent = `App init failed: ${e.message}`;
});
