#!/usr/bin/env python3
"""Signed ETH/USD price feeder for the local educational Ethereum lab."""

import json
import logging
import os
import random
import time
from pathlib import Path

from eth_account import Account
from web3 import Web3

RPC_URL = os.getenv("GETH_RPC_URL", "http://geth:8545")
CHAIN_ID = int(os.getenv("CHAIN_ID", "1337"))
INTERVAL_SECONDS = float(os.getenv("FEEDER_INTERVAL_SECONDS", "15"))
GAS_LIMIT = int(os.getenv("FEEDER_GAS_LIMIT", "5000000"))

DATA_DIR = Path("/data")
MANIFEST_PATH = Path(os.getenv("DEPLOYMENTS_JSON", str(DATA_DIR / "lab-contracts" / "deployments.json")))
ABI_PATH = Path(os.getenv("ORACLE_ABI_PATH", str(DATA_DIR / "lab-contracts" / "abi" / "PriceOracle.json")))
ACCOUNTS_PATH = Path(os.getenv("ACCOUNTS_JSON", str(DATA_DIR / "lab-accounts" / "accounts.json")))

CENTS_SCALE = 10**6  # $1.00 in a price integer with 8 decimal places.
MIN_CENTS = 7000
MAX_CENTS = 10000

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [oracle-feeder] %(levelname)s %(message)s",
)


def load_runtime_config():
    with MANIFEST_PATH.open("r", encoding="utf-8") as file:
        manifest = json.load(file)
    oracle_entry = manifest.get("contracts", {}).get("price-oracle")
    if not oracle_entry or not oracle_entry.get("address"):
        raise RuntimeError("price-oracle address is missing from deployments.json")

    with ABI_PATH.open("r", encoding="utf-8") as file:
        abi = json.load(file)

    with ACCOUNTS_PATH.open("r", encoding="utf-8") as file:
        accounts = json.load(file)
    hidden_accounts = accounts.get("hidden", [])
    hidden2 = next(
        (account for account in hidden_accounts if account.get("name") == "hidden2"),
        None,
    )
    if not hidden2 or not hidden2.get("privateKey"):
        raise RuntimeError("hidden2 private key is missing from accounts.json")

    return oracle_entry["address"], abi, hidden2["privateKey"]


def format_price(cents):
    return f"${cents // 100}.{cents % 100:02d}"


def next_price_cents(current_cents):
    delta = random.randint(-100, 100)
    if delta == 0:
        delta = random.choice((-1, 1))

    candidate = max(MIN_CENTS, min(MAX_CENTS, current_cents + delta))
    if candidate == current_cents:
        candidate = max(MIN_CENTS, min(MAX_CENTS, current_cents - delta))
    return candidate


def main():
    oracle_address, oracle_abi, private_key = load_runtime_config()
    web3 = Web3(Web3.HTTPProvider(RPC_URL, request_kwargs={"timeout": 30}))
    if not web3.is_connected():
        raise RuntimeError(f"cannot connect to Geth RPC at {RPC_URL}")
    if web3.eth.chain_id != CHAIN_ID:
        raise RuntimeError(
            f"unexpected chain id: expected {CHAIN_ID}, got {web3.eth.chain_id}"
        )

    account = Account.from_key(private_key)
    oracle = web3.eth.contract(
        address=Web3.to_checksum_address(oracle_address),
        abi=oracle_abi,
    )
    current_price = int(oracle.functions.currentPrice().call())
    current_cents = current_price // CENTS_SCALE

    logging.info(
        "connected to chain %s; oracle=%s; signer=%s; current price=%s",
        CHAIN_ID,
        oracle.address,
        account.address,
        format_price(current_cents),
    )

    while True:
        time.sleep(INTERVAL_SECONDS)
        candidate_cents = next_price_cents(current_cents)
        candidate_price = candidate_cents * CENTS_SCALE
        try:
            nonce = web3.eth.get_transaction_count(account.address, "pending")
            transaction = oracle.functions.updatePrice(candidate_price).build_transaction(
                {
                    "from": account.address,
                    "chainId": CHAIN_ID,
                    "nonce": nonce,
                    "gas": GAS_LIMIT,
                    "gasPrice": web3.eth.gas_price,
                }
            )
            signed = account.sign_transaction(transaction)
            raw_transaction = getattr(
                signed, "raw_transaction", getattr(signed, "rawTransaction", None)
            )
            if raw_transaction is None:
                raise RuntimeError("eth-account did not return signed transaction bytes")

            tx_hash = web3.eth.send_raw_transaction(raw_transaction)
            receipt = web3.eth.wait_for_transaction_receipt(tx_hash, timeout=120)

            if int(receipt.status) == 1:
                current_cents = candidate_cents
                logging.info(
                    "published %s (tx=%s)",
                    format_price(current_cents),
                    tx_hash.hex(),
                )
            else:
                logging.error(
                    "update reverted (tx=%s); published price remains %s",
                    tx_hash.hex(),
                    format_price(current_cents),
                )
        except Exception:
            logging.exception(
                "update attempt for %s failed; keeping published price %s",
                format_price(candidate_cents),
                format_price(current_cents),
            )


if __name__ == "__main__":
    try:
        main()
    except Exception:
        logging.exception("oracle feeder failed during startup")
        raise
