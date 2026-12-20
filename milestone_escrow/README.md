# Milestone Escrow (`milestone_escrow`)

A standalone Soroban contract that lets a client pay a freelancer per
milestone. The client deposits the full price up front, releases each
milestone when it is delivered (in any order), and can reclaim every
unreleased milestone once the deadline has passed.

There is no dispute logic on purpose: the client alone decides releases, and
the deadline alone decides refunds.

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

### `create(client, freelancer, token, milestones: Vec<i128>, deadline: u64) -> Result<u64, Error>`

Creates an escrow and moves the sum of `milestones` of `token` from `client`
into the contract.

- Requires `client` authorization.
- `milestones` must have 1 to `MAX_MILESTONES` (50) entries, each greater than `0`.
- `deadline` is a Unix timestamp and must be later than the current ledger time.
- Emits `EscrowCreated` and returns the new escrow ID (starting at `1`).

### `release(id, index: u32) -> Result<(), Error>`

Pays milestone `index` (counting from `0`) of escrow `id` to the freelancer.

- Requires the escrow client's authorization.
- Milestones can be released in any order, before or after the deadline, as
  long as they have not been released or refunded already.
- Emits `MilestoneReleased`.

### `refund_remaining(id) -> Result<i128, Error>`

Returns every milestone still `Pending` to the client and marks it `Refunded`.

- Requires the escrow client's authorization.
- Only allowed when the ledger timestamp is at or after `deadline`.
- Emits `RemainingRefunded` and returns the amount refunded.

### `get(id) -> Result<Escrow, Error>`

Returns the escrow, including every milestone's `amount` and `state`
(`Pending`, `Released` or `Refunded`) and the running `released` and
`refunded` totals.

### `escrow_count() -> u64`

Returns the number of escrows created so far.

## Errors

| Code | Name | When |
| --- | --- | --- |
| `1` | `InvalidMilestones` | `milestones` is empty or has more than 50 entries. |
| `2` | `InvalidAmount` | A milestone amount is zero or negative. |
| `3` | `AmountOverflow` | The milestone amounts add up to more than `i128::MAX`. |
| `4` | `InvalidDeadline` | `deadline` is not after the current ledger timestamp. |
| `5` | `EscrowNotFound` | No escrow exists for the ID. |
| `6` | `InvalidIndex` | The milestone index is out of range. |
| `7` | `AlreadyReleased` | The milestone was already released. |
| `8` | `AlreadyRefunded` | The milestone was already refunded. |
| `9` | `DeadlineNotReached` | `refund_remaining` was called before `deadline`. |
| `10` | `NothingToRefund` | Every milestone is already released or refunded. |
| `11` | `CounterOverflow` | The escrow ID counter reached `u64::MAX`. |

A call without the required signature fails with the host's auth error,
not with one of the codes above.

## Events

| Event | Topics | Data |
| --- | --- | --- |
| `EscrowCreated` | `id`, `client`, `freelancer` | `token`, `total`, `milestone_count`, `deadline` |
| `MilestoneReleased` | `id`, `freelancer` | `index`, `amount`, `total_released` |
| `RemainingRefunded` | `id`, `client` | `amount`, `milestones_refunded` |

## Storage and TTLs

- The escrow ID counter lives in **instance** storage.
- Each escrow is one **persistent** entry, `Escrow(id)`.
- Every write extends both TTLs to 120 days (2,073,600 ledgers) once they drop
  below 30 days (518,400 ledgers).

## Build and test

Run these from inside `milestone_escrow/`:

```sh
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32v1-none --release
```

The contract is written to
`target/wasm32v1-none/release/milestone_escrow.wasm`.

## Testnet deployment with the `stellar` CLI

Copy `.env.example` to `.env` if you want to keep your values somewhere. Never
commit real secret keys.

1. Create and fund two testnet identities:
   ```sh
   stellar keys generate client --network testnet --fund
   stellar keys generate freelancer --network testnet --fund
   ```
2. Build and deploy:
   ```sh
   cargo build --target wasm32v1-none --release
   stellar contract deploy \
     --wasm target/wasm32v1-none/release/milestone_escrow.wasm \
     --source client \
     --network testnet \
     --alias milestone_escrow
   ```
3. Use native XLM (its Stellar Asset Contract) as the token:
   ```sh
   TOKEN=$(stellar contract id asset --asset native --network testnet)
   ```
4. Create an escrow with three milestones (1, 2 and 3 XLM, in stroops) and a
   deadline 10 minutes from now:
   ```sh
   stellar contract invoke --id milestone_escrow --source client --network testnet \
     -- create \
     --client $(stellar keys address client) \
     --freelancer $(stellar keys address freelancer) \
     --token $TOKEN \
     --milestones '[10000000, 20000000, 30000000]' \
     --deadline $(( $(date +%s) + 600 ))
   ```
   The call prints the escrow ID, `1` for the first escrow.
5. Release the second milestone, then inspect the escrow:
   ```sh
   stellar contract invoke --id milestone_escrow --source client --network testnet \
     -- release --id 1 --index 1

   stellar contract invoke --id milestone_escrow --source client --network testnet \
     -- get --id 1
   ```
6. After the deadline, reclaim the milestones that were not released:
   ```sh
   stellar contract invoke --id milestone_escrow --source client --network testnet \
     -- refund_remaining --id 1
   ```
