# Donation Matching Pool (`donation_matching`)

A standalone Soroban contract for grant programmes that match community
donations up to a cap. A sponsor deposits a matching budget for a
beneficiary. Until `end`, each donation goes straight to the beneficiary
together with a match from the pool. After `end`, the sponsor takes back
whatever was not used.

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
- `src/lib.rs`: the contract, the matching maths, errors and events.
- `src/test.rs`: unit tests for every function and every error path.
- `.env.example`: placeholder values for the testnet commands below.

## Matching maths

`match_ratio_bps` is in basis points of the donation: `10_000` matches 1:1,
`5_000` adds 50%, `20_000` doubles the donation. The match for a donation is

```
min(floor(amount * match_ratio_bps / 10_000), remaining)
```

where `remaining` is the matching budget still in the pool. The product is
computed in a way that cannot overflow `i128`. When the pool cannot cover the
full match, the donation gets a **partial match** of whatever is left. Once
the pool is empty, donations still go through to the beneficiary, unmatched,
until `end`.

## Contract functions

### `create(sponsor, beneficiary, token, match_ratio_bps: u32, cap: i128, end: u64) -> Result<u64, Error>`

Creates a pool and moves `cap` of `token` from `sponsor` into the contract.

- Requires `sponsor` authorization.
- `match_ratio_bps` must be between `1` and `MAX_MATCH_RATIO_BPS`
  (`1_000_000`, 100x).
- `cap` must be greater than `0`.
- `end` is a Unix timestamp and must be later than the current ledger time.
- Emits `PoolCreated` and returns the new pool ID (starting at `1`).

### `donate(id, from, amount: i128) -> Result<i128, Error>`

Pays `amount` from `from` to the beneficiary, plus the match from the pool.

- Requires `from` authorization.
- Only allowed while the ledger timestamp is before `end`.
- `amount` must be greater than `0`.
- Emits `Donated` and returns the matched amount.

### `withdraw_unused(id) -> Result<i128, Error>`

Returns the matching funds still in the pool to the sponsor.

- Requires the sponsor's authorization.
- Only allowed when the ledger timestamp is at or after `end`.
- Emits `UnusedWithdrawn` and returns the amount withdrawn.

### `quote_match(id, amount: i128) -> Result<i128, Error>`

Returns the match a donation of `amount` would get right now (`0` after
`end`). Changes nothing.

### `get(id) -> Result<Pool, Error>`

Returns the pool: `sponsor`, `beneficiary`, `token`, `match_ratio_bps`,
`cap`, `remaining`, `end`, `total_donated`, `total_matched` and `withdrawn`.

### `pool_count() -> u64`

Returns the number of pools created so far.

## Errors

| Code | Name | When |
| --- | --- | --- |
| `1` | `InvalidAmount` | A donation amount is zero or negative. |
| `2` | `InvalidRatio` | `match_ratio_bps` is `0` or above `1_000_000`. |
| `3` | `InvalidCap` | `cap` is zero or negative. |
| `4` | `InvalidEnd` | `end` is not after the current ledger timestamp. |
| `5` | `PoolNotFound` | No pool exists for the ID. |
| `6` | `PoolEnded` | `donate` was called at or after `end`. |
| `7` | `PoolNotEnded` | `withdraw_unused` was called before `end`. |
| `8` | `NothingToWithdraw` | The pool has nothing left to withdraw. |
| `9` | `CounterOverflow` | The pool ID counter reached `u64::MAX`. |

A call without the required signature fails with the host's auth error,
not with one of the codes above.

## Events

| Event | Topics | Data |
| --- | --- | --- |
| `PoolCreated` | `id`, `sponsor`, `beneficiary` | `token`, `match_ratio_bps`, `cap`, `end` |
| `Donated` | `id`, `from` | `amount`, `matched`, `remaining` |
| `UnusedWithdrawn` | `id`, `sponsor` | `amount` |

## Storage and TTLs

- The pool ID counter lives in **instance** storage.
- Each pool is one **persistent** entry, `Pool(id)`.
- Every write extends both TTLs to 120 days (2,073,600 ledgers) once they drop
  below 30 days (518,400 ledgers).

## Build and test

Run these from inside `donation_matching/`:

```sh
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32v1-none --release
```

The contract is written to
`target/wasm32v1-none/release/donation_matching.wasm`.

## Testnet deployment with the `stellar` CLI

Copy `.env.example` to `.env` if you want to keep your values somewhere. Never
commit real secret keys.

1. Create and fund three testnet identities:
   ```sh
   stellar keys generate sponsor --network testnet --fund
   stellar keys generate beneficiary --network testnet --fund
   stellar keys generate donor --network testnet --fund
   ```
2. Build and deploy:
   ```sh
   cargo build --target wasm32v1-none --release
   stellar contract deploy \
     --wasm target/wasm32v1-none/release/donation_matching.wasm \
     --source sponsor \
     --network testnet \
     --alias donation_matching
   ```
3. Use native XLM (its Stellar Asset Contract) as the token:
   ```sh
   TOKEN=$(stellar contract id asset --asset native --network testnet)
   ```
4. Create a 1:1 pool with a 10 XLM cap (in stroops) that ends in 10 minutes:
   ```sh
   stellar contract invoke --id donation_matching --source sponsor --network testnet \
     -- create \
     --sponsor $(stellar keys address sponsor) \
     --beneficiary $(stellar keys address beneficiary) \
     --token $TOKEN \
     --match_ratio_bps 10000 \
     --cap 100000000 \
     --end $(( $(date +%s) + 600 ))
   ```
   The call prints the pool ID, `1` for the first pool.
5. Donate 2 XLM; the beneficiary receives 4 XLM:
   ```sh
   stellar contract invoke --id donation_matching --source donor --network testnet \
     -- donate --id 1 --from $(stellar keys address donor) --amount 20000000

   stellar contract invoke --id donation_matching --source donor --network testnet \
     -- get --id 1
   ```
6. After `end`, the sponsor reclaims the unused budget:
   ```sh
   stellar contract invoke --id donation_matching --source sponsor --network testnet \
     -- withdraw_unused --id 1
   ```
