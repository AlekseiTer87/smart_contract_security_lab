const fs = require("fs");
const express = require("express");
const { Transaction } = require("ethers");

const app = express();
app.use(express.json({ limit: "2mb" }));

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  if (req.headers["access-control-request-private-network"] === "true") {
    res.setHeader("Access-Control-Allow-Private-Network", "true");
  }
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

const GETH_RPC_URL = process.env.GETH_RPC_URL || "http://geth:8545";
const STUDENT_ADDR_FILE = process.env.STUDENT_ADDR_FILE || "/data/user.address";
const API_LEVEL = Number.parseInt(process.env.OTS_API_LEVEL || "8", 10);
const MAX_PAGE_SIZE = Number.parseInt(process.env.OTS_MAX_PAGE_SIZE || "25", 10);
const TRACE_TIMEOUT = process.env.OTS_TRACE_TIMEOUT || "10s";
const SEARCH_INTERNAL = (process.env.OTS_SEARCH_INTERNAL || "true") === "true";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const CORS_ALLOW_ANY = (process.env.CORS_ALLOW_ANY || "false") === "true";
const CORS_ALLOW_PRIVATE_NETWORKS = (process.env.CORS_ALLOW_PRIVATE_NETWORKS || "false") === "true";
const EXTRA_ALLOWED_ORIGINS = (process.env.CORS_ALLOW_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const REMIX_ALLOWED_ORIGINS = new Set([
  "https://remix.ethereum.org",
  "https://remix-alpha.ethereum.org",
  "https://remix-beta.ethereum.org",
]);
for (const o of EXTRA_ALLOWED_ORIGINS) {
  REMIX_ALLOWED_ORIGINS.add(o);
}

function isAllowedOrigin(origin) {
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


let cachedStudentAddress = null;
let cachedStudentAddressAt = 0;

function getStudentAddress() {
  // Refresh periodically in case the file appears later (e.g. first boot).
  const now = Date.now();
  if (cachedStudentAddress && now - cachedStudentAddressAt < 5_000) {
    return cachedStudentAddress;
  }

  let addr = process.env.STUDENT_ADDRESS;
  if (!addr) {
    try {
      addr = fs.readFileSync(STUDENT_ADDR_FILE, "utf8").trim();
    } catch (e) {
      addr = null;
    }
  }

  addr = normalizeAddress(addr);
  cachedStudentAddress = addr || null;
  cachedStudentAddressAt = now;
  return cachedStudentAddress;
}

app.post("/", async (req, res) => {
  const payload = req.body;
  if (Array.isArray(payload)) {
    const results = await Promise.all(payload.map(handleRequest));
    return res.json(results);
  }
  const result = await handleRequest(payload);
  return res.json(result);
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", chainId: process.env.CHAIN_ID || "1337", studentAddress: getStudentAddress() });
});

async function handleRequest(rpcReq) {
  const id = rpcReq && Object.prototype.hasOwnProperty.call(rpcReq, "id") ? rpcReq.id : null;
  const method = rpcReq ? rpcReq.method : undefined;
  const params = rpcReq && rpcReq.params ? rpcReq.params : [];

  if (!method) {
    return jsonRpcError(id, -32600, "Invalid Request");
  }

  try {
    let result;
    if (method.startsWith("ots_")) {
      result = await handleOts(method, params);
    } else if (method === "erigon_getHeaderByNumber") {
      result = await erigonGetHeaderByNumber(params[0]);
    } else if (method === "eth_getTransactionByHash") {
      const tx = await rpc(method, params);
      result = normalizeTxBasic(tx);
    } else if (method === "eth_getBlockByNumber" || method === "eth_getBlockByHash") {
      const block = await rpc(method, params);
      if (block && params && params[1] === true && Array.isArray(block.transactions)) {
        block.transactions = block.transactions.map((tx) => normalizeTxBasic(tx));
      }
      result = block;
    } else if (method === "eth_accounts" || method === "eth_requestAccounts" || method === "personal_listAccounts") {
      const student = getStudentAddress();
      if (!student) {
        throw new Error("student account is not configured");
      }
      result = [student];
    } else if (method === "eth_coinbase") {
      const student = getStudentAddress();
      if (!student) {
        throw new Error("student account is not configured");
      }
      result = student;
    } else if (method === "eth_sendTransaction") {
      result = await forwardRestrictedSendTransaction(params);
    } else if (method === "eth_sendRawTransaction") {
      result = await forwardRestrictedRawTransaction(params);
    } else if (method === "personal_sendTransaction") {
      result = await forwardRestrictedPersonalSendTransaction(params);
    } else if (method === "personal_unlockAccount") {
      result = await forwardRestrictedPersonalUnlockAccount(params);
    } else if (method === "eth_sign" || method === "eth_signTransaction") {
      result = await forwardRestrictedEthSign(method, params);
    } else if (method === "personal_sign") {
      result = await forwardRestrictedPersonalSign(params);
    } else {
      result = await rpc(method, params);
    }
    return { jsonrpc: "2.0", id, result };
  } catch (err) {
    return jsonRpcError(id, -32000, err.message || "RPC error");
  }
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

async function rpc(method, params) {
  const res = await fetch(GETH_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(json.error.message || "RPC error");
  }
  return json.result;
}

function normalizeAddress(addr) {
  const s = (addr || "").trim().toLowerCase();
  if (!s) return "";
  return s.startsWith("0x") ? s : `0x${s}`;
}

function eqAddress(a, b) {
  return normalizeAddress(a) === normalizeAddress(b);
}

function hexToNumber(hex) {
  if (!hex || hex === "0x") return 0;
  return Number.parseInt(hex, 16);
}

function numberToHex(num) {
  return "0x" + Number(num).toString(16);
}

function hexToBigInt(hex) {
  if (!hex || hex === "0x") return 0n;
  return BigInt(hex);
}

function bigIntToHex(bn) {
  return "0x" + bn.toString(16);
}

function shortInput(input) {
  if (!input || input === "0x") return "0x";
  return input.length >= 10 ? input.slice(0, 10) : input;
}

function sanitizeReceipt(receipt) {
  if (!receipt) return receipt;
  return {
    ...receipt,
    // Otterscan expects `logs` to be an array, not null/undefined.
    logs: Array.isArray(receipt.logs) ? receipt.logs : [],
  };
}

function normalizeTxForOtterscan(tx, receipt) {
  if (!tx) return tx;
  const normalizedTo = tx.to ?? receipt?.contractAddress ?? ZERO_ADDRESS;
  return { ...tx, to: normalizedTo, input: shortInput(tx.input) };
}

function normalizeTxBasic(tx) {
  if (!tx) return tx;
  if (tx.to == null) return { ...tx, to: ZERO_ADDRESS };
  return tx;
}

function ensureStudentFrom(txLike) {
  const student = getStudentAddress();
  if (!student) {
    throw new Error("student account is not configured");
  }

  const from = txLike && txLike.from;
  if (!from) {
    throw new Error("missing from address");
  }
  if (!eqAddress(from, student)) {
    throw new Error("only the student account is allowed via this RPC endpoint");
  }
  return student;
}

async function forwardRestrictedSendTransaction(params) {
  const tx = params && params[0];
  ensureStudentFrom(tx);
  return rpc("eth_sendTransaction", params);
}

async function forwardRestrictedRawTransaction(params) {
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

async function forwardRestrictedPersonalSendTransaction(params) {
  const tx = params && params[0];
  ensureStudentFrom(tx);
  return rpc("personal_sendTransaction", params);
}

async function forwardRestrictedPersonalUnlockAccount(params) {
  const student = getStudentAddress();
  if (!student) throw new Error("student account is not configured");
  const addr = params && params[0];
  if (!addr) throw new Error("missing account address");
  if (!eqAddress(addr, student)) {
    throw new Error("only the student account can be unlocked via this RPC endpoint");
  }
  return rpc("personal_unlockAccount", params);
}

async function forwardRestrictedEthSign(method, params) {
  const student = getStudentAddress();
  if (!student) throw new Error("student account is not configured");
  const addr = params && params[0];
  if (!addr) throw new Error("missing account address");
  if (!eqAddress(addr, student)) {
    throw new Error("only the student account can sign via this RPC endpoint");
  }
  return rpc(method, params);
}

async function forwardRestrictedPersonalSign(params) {
  const student = getStudentAddress();
  if (!student) throw new Error("student account is not configured");
  const addr = params && params[1];
  if (!addr) throw new Error("missing account address");
  if (!eqAddress(addr, student)) {
    throw new Error("only the student account can sign via this RPC endpoint");
  }
  return rpc("personal_sign", params);
}

async function handleOts(method, params) {
  switch (method) {
    case "ots_getApiLevel":
      return API_LEVEL;
    case "ots_hasCode":
      return hasCode(params);
    case "ots_getBlockDetails":
      return getBlockDetails(params[0]);
    case "ots_getBlockDetailsByHash":
      return getBlockDetailsByHash(params[0]);
    case "ots_getBlockTransactions":
      return getBlockTransactions(params);
    case "ots_getTransactionError":
      return getTransactionError(params[0]);
    case "ots_traceTransaction":
      return traceTransaction(params[0]);
    case "ots_getInternalOperations":
      return getInternalOperations(params[0]);
    case "ots_getTransactionBySenderAndNonce":
      return getTransactionBySenderAndNonce(params[0], params[1]);
    case "ots_getContractCreator":
      return getContractCreator(params[0]);
    case "ots_searchTransactionsBefore":
      return searchTransactions(params[0], params[1], params[2], "before");
    case "ots_searchTransactionsAfter":
      return searchTransactions(params[0], params[1], params[2], "after");
    default:
      throw new Error(`Unsupported OTS method: ${method}`);
  }
}

function normalizeErigonBlockNumberParam(blockNumber) {
  if (blockNumber == null) return "latest";
  if (typeof blockNumber === "number") return numberToHex(blockNumber);
  if (typeof blockNumber !== "string") return "latest";
  if (blockNumber === "" || blockNumber === "latest" || blockNumber === "earliest" || blockNumber === "pending") {
    return blockNumber;
  }
  if (blockNumber.startsWith("0x") || blockNumber.startsWith("0X")) return blockNumber;
  if (/^[0-9]+$/.test(blockNumber)) return numberToHex(Number(blockNumber));
  return blockNumber;
}

async function erigonGetHeaderByNumber(blockNumber) {
  const block = await rpc("eth_getBlockByNumber", [normalizeErigonBlockNumberParam(blockNumber), false]);
  if (!block) return null;

  // Erigon's header method omits txs/uncles; Otterscan only needs header fields.
  const header = { ...block };
  delete header.transactions;
  delete header.uncles;
  return header;
}

async function hasCode(params) {
  const address = params[0];
  const block = params[1] || "latest";
  const code = await rpc("eth_getCode", [address, block]);
  return code && code !== "0x";
}

async function getBlockDetails(blockNumber) {
  // Use tx hashes so the returned block matches the common "header-ish" shape (transactions: [hash...]).
  const block = await rpc("eth_getBlockByNumber", [normalizeBlockParam(blockNumber), false]);
  return buildBlockDetails(block);
}

async function getBlockDetailsByHash(blockHash) {
  const block = await rpc("eth_getBlockByHash", [blockHash, false]);
  return buildBlockDetails(block);
}

async function buildBlockDetails(block) {
  if (!block) return null;

  const txs = block.transactions || [];
  // Otterscan expects a non-standard `transactionCount` field on the block object.
  // Erigon's rpcdaemon (with Otterscan patches) includes it; geth does not.
  block.transactionCount = txs.length;
  let totalFees = 0n;
  for (const txRef of txs) {
    const txHash = typeof txRef === "string" ? txRef : txRef && txRef.hash;
    if (!txHash) continue;

    const receipt = await rpc("eth_getTransactionReceipt", [txHash]);
    const gasUsed = hexToBigInt(receipt.gasUsed);
    let effectiveGasPrice;
    if (receipt.effectiveGasPrice) {
      effectiveGasPrice = hexToBigInt(receipt.effectiveGasPrice);
    } else {
      const tx = await rpc("eth_getTransactionByHash", [txHash]);
      effectiveGasPrice = hexToBigInt(tx.gasPrice);
    }
    totalFees += gasUsed * effectiveGasPrice;
  }

  return {
    block,
    issuance: {
      blockReward: "0x0",
      uncleReward: "0x0",
      issuance: "0x0",
    },
    totalFees: bigIntToHex(totalFees),
  };
}

async function getBlockTransactions(params) {
  const blockNumber = params[0];
  const page = Number(params[1] || 0);
  const pageSize = Math.min(Number(params[2] || 25), MAX_PAGE_SIZE);

  const block = await rpc("eth_getBlockByNumber", [normalizeBlockParam(blockNumber), true]);
  if (!block) return null;

  const txs = block.transactions || [];
  const start = page * pageSize;
  const end = Math.min(start + pageSize, txs.length);
  const slice = txs.slice(start, end);

  const receipts = [];
  const txOut = [];
  for (const tx of slice) {
    const receipt = await rpc("eth_getTransactionReceipt", [tx.hash]);
    receipts.push(sanitizeReceipt(receipt));
    txOut.push(normalizeTxForOtterscan(tx, receipt));
  }

  return {
    // Otterscan expects this schema (Erigon/Otterscan patches):
    // { fullblock: <block-with-transactions>, receipts: <matching receipts> }
    fullblock: {
      ...block,
      transactionCount: txs.length,
      transactions: txOut,
    },
    receipts,
  };
}

async function getTransactionError(txHash) {
  const trace = await debugTrace(txHash, { onlyTopCall: true });
  if (!trace) return "0x";
  const reason = trace.revertReason || trace.error || "";
  if (!reason) return "0x";
  if (typeof reason === "string" && reason.startsWith("0x")) return reason;
  if (typeof reason === "string") return encodeRevertReason(reason);
  return "0x";
}

async function traceTransaction(txHash) {
  return debugTrace(txHash, { onlyTopCall: false });
}

async function getInternalOperations(txHash) {
  const trace = await debugTrace(txHash, { onlyTopCall: false });
  if (!trace) return [];

  const ops = [];
  walkTrace(trace, 0, ops);
  return ops;
}

function walkTrace(frame, depth, out) {
  if (!frame) return;
  const type = (frame.type || "").toUpperCase();
  const from = frame.from ?? ZERO_ADDRESS;
  const to = frame.to ?? ZERO_ADDRESS;

  const value = frame.value || "0x0";
  const valueBn = hexToBigInt(value);

  if (type === "SELFDESTRUCT" || type === "SUICIDE") {
    out.push({ type: 1, from, to, value });
  } else if (type === "CREATE") {
    out.push({ type: 2, from, to, value });
  } else if (type === "CREATE2") {
    out.push({ type: 3, from, to, value });
  } else if (type === "CALL" || type === "CALLCODE" || type === "DELEGATECALL" || type === "STATICCALL") {
    if (depth > 0 && valueBn > 0n) {
      out.push({ type: 0, from, to, value });
    }
  }

  if (Array.isArray(frame.calls)) {
    for (const child of frame.calls) {
      walkTrace(child, depth + 1, out);
    }
  }
}

async function getTransactionBySenderAndNonce(from, nonceHex) {
  if (!from || nonceHex == null) return null;
  const target = normalizeAddress(from);
  const nonce = hexToNumber(nonceHex);
  const latest = await getLatestBlockNumber();

  for (let b = latest; b >= 0; b--) {
    const block = await rpc("eth_getBlockByNumber", [numberToHex(b), true]);
    if (!block || !Array.isArray(block.transactions)) continue;
    for (const tx of block.transactions) {
      if (eqAddress(tx.from, target) && hexToNumber(tx.nonce) === nonce) {
        return tx.hash;
      }
    }
  }
  return null;
}

async function getContractCreator(contractAddress) {
  if (!contractAddress) return null;
  const target = normalizeAddress(contractAddress);
  const latest = await getLatestBlockNumber();

  for (let b = 0; b <= latest; b++) {
    const block = await rpc("eth_getBlockByNumber", [numberToHex(b), true]);
    if (!block || !Array.isArray(block.transactions)) continue;
    for (const tx of block.transactions) {
      if (tx.to != null) continue;
      const receipt = await rpc("eth_getTransactionReceipt", [tx.hash]);
      if (receipt && receipt.contractAddress && eqAddress(receipt.contractAddress, target)) {
        return { hash: tx.hash, creator: tx.from };
      }
    }
  }
  return null;
}

async function searchTransactions(address, blockNumberHex, pageSize, direction) {
  if (!address) return { txs: [], receipts: [], firstPage: true, lastPage: true };

  const target = normalizeAddress(address);
  const latest = await getLatestBlockNumber();
  const blockNumber = hexToNumber(blockNumberHex || "0x0");
  const size = Math.min(Number(pageSize || 25), MAX_PAGE_SIZE);

  let start;
  let lower;
  if (direction === "before") {
    start = blockNumber === 0 ? latest : Math.max(blockNumber - 1, 0);
    lower = 0;
  } else {
    start = latest;
    lower = blockNumber === 0 ? 0 : blockNumber + 1;
  }

  const txs = [];
  const receipts = [];
  let reachedLowerBound = false;

  if (start < lower) {
    return {
      txs,
      receipts,
      firstPage: direction === "before" ? blockNumber === 0 : true,
      lastPage: true,
    };
  }

  for (let b = start; b >= lower; b--) {
    const block = await rpc("eth_getBlockByNumber", [numberToHex(b), true]);
    if (!block || !Array.isArray(block.transactions)) {
      if (b === lower) reachedLowerBound = true;
      continue;
    }

    const blockMatches = [];
    const blockReceipts = [];

    for (const tx of block.transactions) {
      const { matched, receipt } = await txTouchesAddress(tx, target);
      if (matched) {
        // Otterscan expects a non-standard `timestamp` field on receipts returned by
        // ots_searchTransactionsBefore/After.
        const fullReceipt = receipt || (await rpc("eth_getTransactionReceipt", [tx.hash]));
        blockMatches.push(normalizeTxForOtterscan(tx, fullReceipt));
        blockReceipts.push(sanitizeReceipt({ ...fullReceipt, timestamp: block.timestamp }));
      }
    }

    if (blockMatches.length > 0) {
      txs.push(...blockMatches);
      receipts.push(...blockReceipts);
    }

    if (txs.length >= size && blockMatches.length > 0) {
      reachedLowerBound = b === lower;
      break;
    }

    if (b === lower) reachedLowerBound = true;
  }

  return {
    txs,
    receipts,
    firstPage: direction === "before" ? blockNumber === 0 : true,
    lastPage: reachedLowerBound,
  };
}

async function txTouchesAddress(tx, target) {
  if (eqAddress(tx.from, target) || eqAddress(tx.to, target)) {
    const receipt = await rpc("eth_getTransactionReceipt", [tx.hash]);
    return { matched: true, receipt };
  }

  if (tx.to == null) {
    const receipt = await rpc("eth_getTransactionReceipt", [tx.hash]);
    if (receipt && receipt.contractAddress && eqAddress(receipt.contractAddress, target)) {
      return { matched: true, receipt };
    }
  }

  if (SEARCH_INTERNAL) {
    const trace = await debugTrace(tx.hash, { onlyTopCall: false });
    if (traceContainsAddress(trace, target)) {
      const receipt = await rpc("eth_getTransactionReceipt", [tx.hash]);
      return { matched: true, receipt };
    }
  }

  return { matched: false, receipt: null };
}

function traceContainsAddress(frame, target) {
  if (!frame) return false;
  if (eqAddress(frame.from, target) || eqAddress(frame.to, target)) return true;
  if (Array.isArray(frame.calls)) {
    for (const child of frame.calls) {
      if (traceContainsAddress(child, target)) return true;
    }
  }
  return false;
}

async function debugTrace(txHash, config) {
  const options = {
    tracer: "callTracer",
    timeout: TRACE_TIMEOUT,
    tracerConfig: {
      onlyTopCall: !!config.onlyTopCall,
    },
  };
  return rpc("debug_traceTransaction", [txHash, options]);
}

function normalizeBlockParam(blockParam) {
  if (blockParam == null) return "latest";
  if (typeof blockParam === "string") return blockParam;
  return numberToHex(blockParam);
}

async function getLatestBlockNumber() {
  const hex = await rpc("eth_blockNumber", []);
  return hexToNumber(hex);
}

function encodeRevertReason(reason) {
  const cleaned = reason.replace(/^execution reverted: /i, "");
  const reasonBuf = Buffer.from(cleaned, "utf8");
  const lenHex = reasonBuf.length.toString(16).padStart(64, "0");
  const offsetHex = (32).toString(16).padStart(64, "0");
  const padded = padTo32(reasonBuf);
  return (
    "0x08c379a0" +
    offsetHex +
    lenHex +
    padded.toString("hex")
  );
}

function padTo32(buf) {
  const pad = (32 - (buf.length % 32)) % 32;
  if (pad === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(pad)]);
}

const port = Number.parseInt(process.env.PORT || "8547", 10);
app.listen(port, () => {
  console.log(`[ots-bridge] listening on ${port}, proxying to ${GETH_RPC_URL}`);
});
