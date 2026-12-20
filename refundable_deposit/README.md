# Refundable Deposit (`refundable_deposit`)

A standalone Soroban contract for deposits that go back to the payer if they
are not claimed. A payer locks a deposit for a holder (a landlord, a venue, a
rental shop). Until `expiry` the holder can claim part or all of it. From
`expiry` onwards anyone can trigger the refund of whatever is left.

## Prerequisites

- Rust 1.84+ with the `wasm32v1-none` target. `soroban-sdk` 27 refuses
  `wasm32-unknown-unknown` on Rust 1.82+, because that target turns on WASM
  features the Soroban host does not support.
  ```sh
  rustup target add wasm32v1-none
  ```
- The [Stellar CLI](https://developers.stellar.org/docs/tools/developer-tools/cli/install-cli)
  (`stellar`), for testnet deployment.

## Project structure

- `Cargo.toml`: a standalone workspace pinned to `soroban-sdk = "27.0.1"`.
- `src/lib.rs`: the contract, its errors and its events.
- `src/test.rs`: unit tests for every function and every error path.
- `.env.example`: placeholder values for the testnet commands below.

## Contract functions

### `deposit(payer, holder, token, amount: i128, expiry: u64) -> Result<u64, Error>`

Moves `amount` of `token` from `payer` into the contract for `holder`.

- Requires `payer` authorization.
- `amount` must be greater than `0`.
- `expiry` is a Unix timestamp and must be later than the current ledger time.
- Emits `Deposited` and returns the new deposit ID (starting at `1`).

### `claim(id, amount: i128) -> Result<i128, Error>`

Pays `amount` of deposit `id` to the holder.

- Requires the holder's authorization.
- Only allowed while the ledger timestamp is before `expiry`.
- Can be called several times; each claim takes part of what is left.
- Emits `Claimed` and returns the amount still held.

### `refund(id) -> Result<i128, Error>`

Returns the unclaimed remainder of deposit `id` to the payer.

- Anyone can call it, with no signature, because the funds can only go back
  to the payer.
- Only allowed when the ledger timestamp is at or after `expiry`.
- Succeeds once per deposit. If the holder claimed everything, it still marks
  the deposit refunded and returns `0`.
- Emits `Refunded` and returns the amount refunded.

### `get(id) -> Result<Deposit, Error>`

Returns the deposit: `payer`, `holder`, `token`, `amount`, `claimed`,
`expiry` and `refunded`.

### `remaining(id) -> Result<i128, Error>`

Returns the amount of deposit `id` still held by the contract (`0` once
refunded).

### `deposit_count() -> u64`

Returns the number of deposits created so far.

## Errors

| Code | Name | When |
| --- | --- | --- |
| `1` | `InvalidAmount` | A deposit or claim amount is zero or negative. |
| `2` | `InvalidExpiry` | `expiry` is not after the current ledger timestamp. |
| `3` | `DepositNotFound` | No deposit exists for the ID. |
| `4` | `Expired` | `claim` was called at or after `expiry`. |
| `5` | `NotExpired` | `refund` was called before `expiry`. |
| `6` | `InsufficientRemaining` | The claim is larger than what is left. |
| `7` | `AlreadyRefunded` | The deposit was already refunded. |
| `8` | `CounterOverflow` | The deposit ID counter reached `u64::MAX`. |

A call without the required signature fails with the host's auth error,
not with one of the codes above.

## Events

| Event | Topics | Data |
| --- | --- | --- |
| `Deposited` | `id`, `payer`, `holder` | `token`, `amount`, `expiry` |
| `Claimed` | `id`, `holder` | `amount`, `remaining` |
| `Refunded` | `id`, `payer` | `amount` |

## Storage and TTLs

- The deposit ID counter lives in **instance** storage.
- Each deposit is one **persistent** entry, `Deposit(id)`.
- Every write extends both TTLs to 120 days (2,073,600 ledgers) once they drop
  below 30 days (518,400 ledgers).

## Build and test

Run these from inside `refundable_deposit/`:

```sh
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32v1-none --release
```

The contract is written to
`target/wasm32v1-none/release/refundable_deposit.wasm`.

## Testnet deployment with the `stellar` CLI

Copy `.env.example` to `.env` if you want to keep your values somewhere. Never
commit real secret keys.

1. Create and fund two testnet identities:
   ```sh
   stellar keys generate payer --network testnet --fund
   stellar keys generate holder --network testnet --fund
   ```
2. Build and deploy:
   ```sh
   cargo build --target wasm32v1-none --release
   stellar contract deploy \
     --wasm target/wasm32v1-none/release/refundable_deposit.wasm \
     --source payer \
     --network testnet \
     --alias refundable_deposit
   ```
3. Use native XLM (its Stellar Asset Contract) as the token:
   ```sh
   TOKEN=$(stellar contract id asset --asset native --network testnet)
   ```
4. Lock a 5 XLM deposit (in stroops) that expires in 10 minutes:
   ```sh
   stellar contract invoke --id refundable_deposit --source payer --network testnet \
     -- deposit \
     --payer $(stellar keys address payer) \
     --holder $(stellar keys address holder) \
     --token $TOKEN \
     --amount 50000000 \
     --expiry $(( $(date +%s) + 600 ))
   ```
   The call prints the deposit ID, `1` for the first deposit.
5. As the holder, claim 2 XLM before expiry, then check what is left:
   ```sh
   stellar contract invoke --id refundable_deposit --source holder --network testnet \
     -- claim --id 1 --amount 20000000

   stellar contract invoke --id refundable_deposit --source payer --network testnet \
     -- remaining --id 1
   ```
6. After expiry, anyone can return the rest to the payer:
   ```sh
   stellar contract invoke --id refundable_deposit --source holder --network testnet \
     -- refund --id 1
   ```
