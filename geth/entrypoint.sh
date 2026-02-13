#!/bin/sh
set -eu

DATADIR="${DATADIR:-/data}"
NETWORK_ID="${NETWORK_ID:-1337}"
CHAIN_ID="${CHAIN_ID:-1337}"
CLIQUE_PERIOD="${CLIQUE_PERIOD:-10}"
CLIQUE_EPOCH="${CLIQUE_EPOCH:-30000}"
HTTP_ADDR="${HTTP_ADDR:-0.0.0.0}"
HTTP_PORT="${HTTP_PORT:-8545}"
ALLOC_BALANCE="${ALLOC_BALANCE:-0x3635C9ADC5DEA00000}"
STUDENT_ALLOC_BALANCE="${STUDENT_ALLOC_BALANCE:-0x8AC7230489E80000}"
HIDDEN_ACCOUNTS_COUNT="${HIDDEN_ACCOUNTS_COUNT:-3}"

KEYPASS_FILE="/geth/password.txt"
SIGNER_KEY="/geth/signer.key"
USER_KEY="/geth/user.key"

GENESIS_FILE="$DATADIR/genesis.json"
SIGNER_ADDR_FILE="$DATADIR/validator.address"
USER_ADDR_FILE="$DATADIR/user.address"
ACCOUNTS_DIR="$DATADIR/lab-accounts"
ACCOUNTS_JSON="$ACCOUNTS_DIR/accounts.json"

mkdir -p "$DATADIR"

extract_addr() {
  # geth output sometimes prints addresses like {deadbeef...} (without 0x)
  # and sometimes includes 0x...; normalize to 0x-prefixed lower-hex.
  sed -nE 's/.*(0x)?([0-9a-fA-F]{40}).*/0x\2/p' | head -n1
}

random_hex_32() {
  # 32 random bytes as 64 lowercase hex chars.
  # Prefer od (present in most base images); fall back to hexdump if needed.
  if command -v od >/dev/null 2>&1; then
    dd if=/dev/urandom bs=32 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n'
    return
  fi
  if command -v hexdump >/dev/null 2>&1; then
    dd if=/dev/urandom bs=32 count=1 2>/dev/null | hexdump -ve '1/1 "%02x"'
    return
  fi
  echo "[geth] Neither od nor hexdump is available to generate random keys"
  exit 1
}

derive_addr_from_privkey_file() {
  keyfile="$1"
  tmpdir="$DATADIR/.tmp-addr"
  rm -rf "$tmpdir"
  mkdir -p "$tmpdir"
  # Import into a throwaway keystore just to derive the address.
  addr=$(
    geth account import --datadir "$tmpdir" --password "$KEYPASS_FILE" "$keyfile" 2>/dev/null | extract_addr || true
  )
  rm -rf "$tmpdir"
  echo "$addr"
}

init_needed=false
if [ ! -d "$DATADIR/geth/chaindata" ]; then
  init_needed=true
fi

if [ "$init_needed" = "true" ]; then
  echo "[geth] Initializing data directory..."

  SIGNER_ADDRESS=$(
    geth account import --datadir "$DATADIR" --password "$KEYPASS_FILE" "$SIGNER_KEY" 2>/dev/null | extract_addr || true
  )
  if [ -z "$SIGNER_ADDRESS" ]; then
    SIGNER_ADDRESS=$(geth account list --datadir "$DATADIR" | extract_addr || true)
  fi
  if [ -z "$SIGNER_ADDRESS" ]; then
    echo "[geth] Failed to import signer key"
    exit 1
  fi
  echo "$SIGNER_ADDRESS" > "$SIGNER_ADDR_FILE"

  USER_ADDRESS=$(
    geth account import --datadir "$DATADIR" --password "$KEYPASS_FILE" "$USER_KEY" 2>/dev/null | extract_addr || true
  )
  if [ -z "$USER_ADDRESS" ]; then
    # If the keystore already contains this address, `account import` fails with
    # "account already exists" and prints no address. Derive the address from the
    # raw private key instead.
    USER_ADDRESS=$(derive_addr_from_privkey_file "$USER_KEY")
  fi
  if [ -z "$USER_ADDRESS" ]; then
    echo "[geth] Failed to import/derive student key"
    exit 1
  fi
  echo "$USER_ADDRESS" > "$USER_ADDR_FILE"

  VANITY=$(printf '%064s' 0 | tr ' ' '0')
  SIG=$(printf '%130s' 0 | tr ' ' '0')
  SIGNER_NO0X=$(echo "$SIGNER_ADDRESS" | sed 's/^0x//')
  EXTRA_DATA="0x${VANITY}${SIGNER_NO0X}${SIG}"

  cat > "$GENESIS_FILE" <<EOF
{
  "config": {
    "chainId": ${CHAIN_ID},
    "homesteadBlock": 0,
    "eip150Block": 0,
    "eip155Block": 0,
    "eip158Block": 0,
    "byzantiumBlock": 0,
    "constantinopleBlock": 0,
    "petersburgBlock": 0,
    "istanbulBlock": 0,
    "muirGlacierBlock": 0,
    "berlinBlock": 0,
    "londonBlock": 0,
    "arrowGlacierBlock": 0,
    "grayGlacierBlock": 0,
    "clique": {
      "period": ${CLIQUE_PERIOD},
      "epoch": ${CLIQUE_EPOCH}
    }
  },
  "nonce": "0x0",
  "timestamp": "0x0",
  "extraData": "${EXTRA_DATA}",
  "gasLimit": "0x1c9c380",
  "difficulty": "0x1",
  "mixHash": "0x0000000000000000000000000000000000000000000000000000000000000000",
  "coinbase": "0x0000000000000000000000000000000000000000",
  "alloc": {
    "${SIGNER_ADDRESS}": { "balance": "${ALLOC_BALANCE}" },
    "${USER_ADDRESS}": { "balance": "${STUDENT_ALLOC_BALANCE}" }
  },
  "baseFeePerGas": "0x7"
}
EOF

  echo "[geth] Wrote genesis to $GENESIS_FILE"
  geth init --datadir "$DATADIR" "$GENESIS_FILE"
fi

if [ -f "$SIGNER_ADDR_FILE" ]; then
  SIGNER_ADDRESS=$(cat "$SIGNER_ADDR_FILE")
else
  SIGNER_ADDRESS=$(geth account list --datadir "$DATADIR" | extract_addr || true)
fi

if [ -z "$SIGNER_ADDRESS" ]; then
  echo "[geth] No signer address found"
  exit 1
fi

if [ -f "$USER_ADDR_FILE" ]; then
  USER_ADDRESS=$(cat "$USER_ADDR_FILE")
else
  USER_ADDRESS=$(derive_addr_from_privkey_file "$USER_KEY")
  if [ -z "$USER_ADDRESS" ]; then
    echo "[geth] No student address found"
    exit 1
  fi
  echo "$USER_ADDRESS" > "$USER_ADDR_FILE"
fi

SIGNER_NO0X=$(echo "$SIGNER_ADDRESS" | sed 's/^0x//')
USER_NO0X=$(echo "$USER_ADDRESS" | sed 's/^0x//')

# Ensure the keystore contains a single, decryptable keyfile for each deterministic account.
# This prevents "could not decrypt key with given password" if old keyfiles exist with a different passphrase.
KEYSTORE_DIR="$DATADIR/keystore"
if [ -d "$KEYSTORE_DIR" ]; then
  rm -f "$KEYSTORE_DIR"/*--"$SIGNER_NO0X" "$KEYSTORE_DIR"/*--"$USER_NO0X" 2>/dev/null || true
fi

echo "[geth] Importing signer + student keys into keystore..."
if ! geth account import --datadir "$DATADIR" --password "$KEYPASS_FILE" "$SIGNER_KEY" >/dev/null 2>&1; then
  echo "[geth] Failed to import signer key into keystore"
  exit 1
fi
if ! geth account import --datadir "$DATADIR" --password "$KEYPASS_FILE" "$USER_KEY" >/dev/null 2>&1; then
  echo "[geth] Failed to import student key into keystore"
  exit 1
fi

mkdir -p "$ACCOUNTS_DIR"
chmod 700 "$ACCOUNTS_DIR"

# Persist student account details (address + raw key) for later use.
STUDENT_PRIVKEY=$(tr -d '\n' < "$USER_KEY")
printf '%s\n' "$STUDENT_PRIVKEY" > "$ACCOUNTS_DIR/student.key"
chmod 600 "$ACCOUNTS_DIR/student.key"
printf '%s\n' "$USER_ADDRESS" > "$ACCOUNTS_DIR/student.address"
chmod 600 "$ACCOUNTS_DIR/student.address"

# Create N hidden accounts (raw private keys) for deployment/simulation scripts.
i=1
while [ "$i" -le "$HIDDEN_ACCOUNTS_COUNT" ]; do
  keyfile="$ACCOUNTS_DIR/hidden${i}.key"
  addrfile="$ACCOUNTS_DIR/hidden${i}.address"

  if [ ! -f "$keyfile" ]; then
    random_hex_32 > "$keyfile"
    chmod 600 "$keyfile"
  fi

  if [ ! -f "$addrfile" ]; then
    addr=$(derive_addr_from_privkey_file "$keyfile")
    if [ -z "$addr" ]; then
      echo "[geth] Failed to derive hidden${i} address"
      exit 1
    fi
    printf '%s\n' "$addr" > "$addrfile"
    chmod 600 "$addrfile"
  fi

  i=$((i + 1))
done

# Write a single JSON manifest for scripts/tools.
{
  echo "{"
  echo "  \"chainId\": ${CHAIN_ID},"
  echo "  \"student\": {"
  echo "    \"address\": \"${USER_ADDRESS}\","
  echo "    \"privateKey\": \"0x${STUDENT_PRIVKEY}\""
  echo "  },"
  echo "  \"hidden\": ["
  i=1
  while [ "$i" -le "$HIDDEN_ACCOUNTS_COUNT" ]; do
    addr=$(cat "$ACCOUNTS_DIR/hidden${i}.address")
    pk=$(tr -d '\n' < "$ACCOUNTS_DIR/hidden${i}.key")
    comma=","
    if [ "$i" -eq "$HIDDEN_ACCOUNTS_COUNT" ]; then comma=""; fi
    echo "    { \"name\": \"hidden${i}\", \"address\": \"${addr}\", \"privateKey\": \"0x${pk}\" }${comma}"
    i=$((i + 1))
  done
  echo "  ]"
  echo "}"
} > "$ACCOUNTS_JSON"
chmod 600 "$ACCOUNTS_JSON"

echo "[geth] Student account for Remix:"
echo "  address: ${USER_ADDRESS}"
echo "  privateKey: 0x${STUDENT_PRIVKEY}"
echo "[geth] Hidden accounts saved to: ${ACCOUNTS_JSON}"

# When unlocking multiple accounts, geth expects one password per account (one per line).
UNLOCK_PASSWORD_FILE="$DATADIR/unlock.password"
PASS_LINE=$(head -n 1 "$KEYPASS_FILE" | tr -d '\r\n')
printf '%s\n%s\n' "$PASS_LINE" "$PASS_LINE" > "$UNLOCK_PASSWORD_FILE"
chmod 600 "$UNLOCK_PASSWORD_FILE"

echo "[geth] Starting node with signer $SIGNER_ADDRESS"

exec geth \
  --datadir "$DATADIR" \
  --networkid "$NETWORK_ID" \
  --http --http.addr "$HTTP_ADDR" --http.port "$HTTP_PORT" \
  --http.api "eth,net,web3,debug,txpool,personal" \
  --http.corsdomain "*" \
  --http.vhosts "*" \
  --allow-insecure-unlock \
  --unlock "$SIGNER_ADDRESS,$USER_ADDRESS" \
  --password "$UNLOCK_PASSWORD_FILE" \
  --mine \
  --miner.etherbase "$SIGNER_ADDRESS" \
  --syncmode full \
  --gcmode archive \
  --nodiscover --maxpeers 0
