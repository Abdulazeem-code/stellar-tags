# Time-Locked Gift (`timelocked_gift`)

A standalone Soroban smart contract for sending token gifts that unlock on a
future timestamp and can be reclaimed by the sender if left unclaimed after an
expiry timestamp.

## Prerequisites

- Rust 1.84+ with the `wasm32v1-none` target (required by `soroban-sdk` 27 on Rust 1.82+ instead of `wasm32-unknown-unknown`):
  ```sh
  rustup target add wasm32v1-none
  ```
- [Stellar CLI](https://developers.stellar.org/docs/tools/developer-tools/cli/install-cli) (`stellar`) for testnet deployment and invocation.

## Project Structure

- `Cargo.toml` — standalone workspace pinned to `soroban-sdk = "27.0.1"`.
- `src/lib.rs` — contract implementation, storage keys, errors, and events.
- `src/test.rs` — unit tests using the Soroban test token and ledger time helpers.
- `.env.example` — placeholder environment variables for testnet commands.

## Contract Functions

### `send(from, to, token, amount, unlock_at, reclaim_after) -> Result<u64, Error>`
Locks `amount` of `token` from `from` for recipient `to`.

- Requires authorization from `from`.
- `amount` must be strictly greater than `0`.
- `unlock_at` and `reclaim_after` are Unix timestamps in seconds, and `reclaim_after` must be strictly greater than `unlock_at`.
- Transfers `amount` from `from` into the contract.
- Stores the gift in persistent storage, increments the instance counter, extends TTLs for both instance and persistent storage, and emits `GiftSent`.
- Returns the newly assigned gift ID (`u64`).

### `claim(id) -> Result<(), Error>`
Claims gift `id` as the recipient (`to`).

- Fails if the gift does not exist, was already claimed, was already reclaimed, or if the current ledger timestamp is strictly before `unlock_at`.
- Requires authorization from `gift.to`.
- Marks the gift `Claimed`, extends TTLs for instance and persistent storage, transfers `gift.amount` to `gift.to`, and emits `GiftClaimed`.

### `reclaim(id) -> Result<(), Error>`
Reclaims unclaimed gift `id` as the sender (`from`).

- Fails if the gift does not exist, was already claimed, was already reclaimed, or if the current ledger timestamp is strictly before `reclaim_after`.
- Requires authorization from `gift.from`.
- Marks the gift `Reclaimed`, extends TTLs for instance and persistent storage, transfers `gift.amount` back to `gift.from`, and emits `GiftReclaimed`.

### `get_gift(id) -> Result<Gift, Error>`
Returns the stored `Gift` record (`id`, `from`, `to`, `token`, `amount`, `unlock_at`, `reclaim_after`, `status`), or `GiftNotFound`.

### `gift_count() -> u64`
Returns the total number of gifts created so far.

## Errors

| Code | Name | Meaning |
| --- | --- | --- |
| `1` | `InvalidAmount` | `amount` is zero or negative. |
| `2` | `InvalidSchedule` | `reclaim_after <= unlock_at`. |
| `3` | `GiftNotFound` | No gift exists for the given ID. |
| `4` | `NotUnlockedYet` | Ledger timestamp is before `unlock_at`. |
| `5` | `ReclaimNotReady` | Ledger timestamp is before `reclaim_after`. |
| `6` | `AlreadyClaimed` | Gift has already been claimed by the recipient. |
| `7` | `AlreadyReclaimed` | Gift has already been reclaimed by the sender. |
| `8` | `CounterOverflow` | Gift ID counter reached `u64::MAX`. |

## Events

Every state-changing call emits a Soroban `#[contractevent]`:

- `GiftSent` (topics: `id`, `from`, `to`; data: `token`, `amount`, `unlock_at`, `reclaim_after`)
- `GiftClaimed` (topics: `id`, `to`; data: `token`, `amount`)
- `GiftReclaimed` (topics: `id`, `from`; data: `token`, `amount`)

## Storage & TTLs

- `DataKey::Counter` is stored in **instance** storage.
- `DataKey::Gift(id)` is stored in **persistent** storage.
- Every write extends TTLs with a threshold of 30 days (`518,400` ledgers) and an extend-to target of 120 days (`2,073,600` ledgers).

## Development & Verification

Run all commands from inside `timelocked_gift/`:

```sh
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32v1-none --release
```

The compiled WASM is written to:
`target/wasm32v1-none/release/timelocked_gift.wasm`

## Testnet Deployment (`stellar` CLI)

1. Copy `.env.example` to `.env` (never commit real secrets) and fill in your placeholders.
2. Create and fund a testnet identity:
   ```sh
   stellar keys generate --global sender --network testnet
   stellar keys fund sender --network testnet
   ```
3. Build and deploy the contract:
   ```sh
   cargo build --target wasm32v1-none --release
   stellar contract deploy \
     --wasm target/wasm32v1-none/release/timelocked_gift.wasm \
     --source sender \
     --network testnet
   ```
4. Example invocations (replace placeholders with real addresses/timestamps):
   ```sh
   # Send a gift
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --source sender \
     --network testnet \
     -- send \
     --from <SENDER_ADDRESS> \
     --to <RECIPIENT_ADDRESS> \
     --token <TOKEN_CONTRACT_ID> \
     --amount 10000000 \
     --unlock_at <UNLOCK_UNIX_TIMESTAMP> \
     --reclaim_after <RECLAIM_UNIX_TIMESTAMP>

   # Read a gift
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --network testnet \
     -- get_gift \
     --id 1

   # Claim after unlock_at (as recipient)
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --source recipient \
     --network testnet \
     -- claim \
     --id 1

   # Reclaim after reclaim_after (as sender, if unclaimed)
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --source sender \
     --network testnet \
     -- reclaim \
     --id 1
   ```
