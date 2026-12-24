# Tip Jar (`tip_jar`)

A standalone Soroban smart contract for creator tip jars with short notes,
per-owner/per-token balances and totals, and a 20-entry ring buffer of recent
tips.

## Prerequisites

- Rust 1.84+ with the `wasm32v1-none` target. `soroban-sdk` 27 refuses
  `wasm32-unknown-unknown` on Rust 1.82+, because that target enables WASM
  features (`reference-types`, `multi-value`) that the Soroban host does not
  support.
  ```sh
  rustup target add wasm32v1-none
  ```
- The [Stellar CLI](https://developers.stellar.org/docs/tools/developer-tools/cli/install-cli)
  (`stellar`), for testnet deployment and contract invocation.

## Project structure

- `Cargo.toml`: standalone workspace pinned to `soroban-sdk = "27.0.1"`.
- `src/lib.rs`: contract entrypoints, 20-entry ring buffer, errors, events,
  and TTL management.
- `src/test.rs`: unit tests covering multiple tippers, 140-byte message limits,
  withdrawals, per-token totals, ring-buffer eviction, overflow checks,
  authorization, events, and storage TTL extension.
- `.env.example`: placeholder environment values for testnet commands.

## Data types

### `Tip`

| Field | Type | Description |
| --- | --- | --- |
| `from` | `Address` | Address that sent the tip. |
| `token` | `Address` | Token contract address transferred. |
| `amount` | `i128` | Tip amount in the token's base units. |
| `message` | `String` | Optional note attached to the tip (at most 140 UTF-8 bytes). |
| `timestamp` | `u64` | Ledger Unix timestamp (seconds) when the tip was recorded. |

## Contract functions

### `tip(from: Address, to: Address, token: Address, amount: i128, message: String) -> Result<(), Error>`

Transfers `amount` of `token` from `from` into the contract, credits `to`'s
withdrawable balance and cumulative `total_received` for `token`, and appends
the tip to `to`'s 20-entry ring buffer.

- Requires authorization from `from`.
- `amount` must be strictly greater than `0`.
- `message` must be at most `MAX_MESSAGE_BYTES` (`140` bytes); empty messages are allowed.
- When `to` already has 20 retained tips, the oldest tip is evicted from the ring buffer.
- Extends persistent and instance storage TTLs and emits `TipSent`.

### `withdraw(owner: Address, token: Address) -> Result<i128, Error>`

Pays out `owner`'s full accumulated contract balance for `token` and resets
their withdrawable balance to `0`.

- Requires authorization from `owner`.
- Fails with `NothingToWithdraw` if `owner` has a zero balance for `token`.
- Leaves `total_received(owner, token)` unchanged so lifetime creator totals remain intact.
- Extends storage TTLs and emits `Withdrawn`.
- Returns the amount withdrawn.

### `balance(owner: Address, token: Address) -> i128`

Returns the current withdrawable `token` balance held in the contract for
`owner` (`0` if none or already withdrawn).

### `total_received(owner: Address, token: Address) -> i128`

Returns the cumulative lifetime `token` amount tipped to `owner`, regardless
of withdrawals or ring-buffer evictions (`0` if none).

### `recent_tips(owner: Address, limit: u32) -> Vec<Tip>`

Returns up to `limit` (capped at `MAX_RECENT_TIPS = 20`) most recent tips
received by `owner`, ordered newest-first. Returns an empty vector if `owner`
has no tips or `limit` is `0`.

## Errors

| Code | Name | When |
| --- | --- | --- |
| `1` | `InvalidAmount` | `amount` is zero or negative. |
| `2` | `MessageTooLong` | `message` exceeds `140` bytes. |
| `3` | `NothingToWithdraw` | `withdraw` was called with a zero balance for `(owner, token)`. |
| `4` | `AmountOverflow` | Adding `amount` would overflow `i128` balance or `total_received`. |

Calls missing the required `from` or `owner` signature fail with the Soroban
host authorization error rather than one of the contract error codes above.

## Events

| Event | Topics | Data |
| --- | --- | --- |
| `TipSent` | `from`, `to`, `token` | `amount`, `message`, `total_received`, `balance`, `timestamp` |
| `Withdrawn` | `owner`, `token` | `amount` |

## Storage and TTLs

- `Balance(owner, token)`: **persistent** `i128` withdrawable balance.
- `TotalReceived(owner, token)`: **persistent** `i128` cumulative tips received.
- `RecentTips(owner)`: **persistent** 20-entry `TipBuffer` ring buffer.
- Every state write extends the touched persistent entries and the contract
  instance TTL to 120 days (`2,073,600` ledgers) when below 30 days (`518,400`
  ledgers).

## Build and test

Run these commands from inside `tip_jar/`:

```sh
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32v1-none --release
```

The compiled contract is written to
`target/wasm32v1-none/release/tip_jar.wasm`.

## Testnet deployment with the `stellar` CLI

Copy `.env.example` to `.env` if you want to store values locally. Never
commit secret keys or real credentials.

Run these commands from inside `tip_jar/`:

1. Create and fund two testnet identities:
   ```sh
   stellar keys generate creator --network testnet --fund
   stellar keys generate tipper --network testnet --fund
   ```
2. Build and deploy the contract:
   ```sh
   cargo build --target wasm32v1-none --release
   stellar contract deploy \
     --wasm target/wasm32v1-none/release/tip_jar.wasm \
     --source creator \
     --network testnet \
     --alias tip_jar
   ```
3. Resolve the native XLM Stellar Asset Contract ID on testnet:
   ```sh
   TOKEN=$(stellar contract id asset --asset native --network testnet)
   ```
4. Send a 2 XLM tip (`20000000` stroops) with a note from `tipper` to `creator`:
   ```sh
   stellar contract invoke \
     --id tip_jar \
     --source tipper \
     --network testnet \
     -- tip \
     --from $(stellar keys address tipper) \
     --to $(stellar keys address creator) \
     --token "$TOKEN" \
     --amount 20000000 \
     --message "Thanks for the Stellar guide!"
   ```
5. Query recent tips, withdrawable balance, and lifetime total received:
   ```sh
   stellar contract invoke \
     --id tip_jar \
     --source creator \
     --network testnet \
     -- recent_tips \
     --owner $(stellar keys address creator) \
     --limit 10

   stellar contract invoke \
     --id tip_jar \
     --source creator \
     --network testnet \
     -- balance \
     --owner $(stellar keys address creator) \
     --token "$TOKEN"

   stellar contract invoke \
     --id tip_jar \
     --source creator \
     --network testnet \
     -- total_received \
     --owner $(stellar keys address creator) \
     --token "$TOKEN"
   ```
6. Withdraw the creator's accumulated XLM balance:
   ```sh
   stellar contract invoke \
     --id tip_jar \
     --source creator \
     --network testnet \
     -- withdraw \
     --owner $(stellar keys address creator) \
     --token "$TOKEN"
   ```
