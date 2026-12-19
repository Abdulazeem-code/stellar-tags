# Linear Vesting (`linear_vesting`)

A standalone Soroban smart contract for linear token vesting with a cliff and
optional revocation.

## Prerequisites

- Rust 1.84+ with the `wasm32v1-none` target (required by `soroban-sdk` 27 on Rust 1.82+ instead of `wasm32-unknown-unknown`):
  ```sh
  rustup target add wasm32v1-none
  ```
- [Stellar CLI](https://developers.stellar.org/docs/tools/developer-tools/cli/install-cli) (`stellar`) for testnet deployment and invocation.

## Project Structure

- `Cargo.toml` — standalone workspace pinned to `soroban-sdk = "27.0.1"`.
- `src/lib.rs` — contract implementation, exact integer vesting math, errors, and events.
- `src/test.rs` — unit tests covering before cliff, at cliff, mid-vesting, after end, revocation at each point, overflow-safe integer math, and all error paths.
- `.env.example` — placeholder environment variables for testnet commands.

## Contract Functions

### `create(grantor, beneficiary, token, total, start, cliff, duration, revocable) -> Result<u64, Error>`
Creates a new vesting schedule and locks `total` of `token` from `grantor` into the contract.

- Requires authorization from `grantor`.
- `total` must be strictly greater than `0`.
- `cliff` and `duration` are offsets in seconds relative to `start`.
- `duration` must be `> 0`, `cliff <= duration`, and `start + duration` must fit in `u64`.
- Extends instance and persistent storage TTLs and emits `ScheduleCreated`.
- Returns the newly assigned schedule ID (`u64`).

### `claim(id) -> Result<i128, Error>`
Claims all vested, unclaimed tokens for `id` as the beneficiary.

- Requires authorization from `schedule.beneficiary`.
- Computes `vested - claimed` using the current ledger timestamp (or `revoked_at` if the schedule has been revoked).
- Fails with `NothingToClaim` if `vested - claimed <= 0`.
- Updates `claimed`, extends storage TTLs, transfers tokens to `beneficiary`, emits `TokensClaimed`, and returns the claimed amount.

### `revoke(id) -> Result<i128, Error>`
Revokes a revocable vesting schedule as the grantor.

- Requires authorization from `schedule.grantor`.
- Fails if the schedule is non-revocable (`NotRevocable`) or already revoked (`AlreadyRevoked`).
- Freezes vesting at the current ledger timestamp (`revoked_at`).
- Already-vested unclaimed tokens stay in the contract and remain claimable by the beneficiary.
- Unvested tokens (`total - vested`) are refunded to the grantor (if `> 0`).
- Extends storage TTLs, emits `ScheduleRevoked`, and returns the refunded amount.

### `vested_amount(id) -> Result<i128, Error>`
Returns the total vested amount at the current ledger timestamp (or `revoked_at`).

### `claimable_amount(id) -> Result<i128, Error>`
Returns `vested - claimed` for schedule `id`.

### `get_schedule(id) -> Result<VestingSchedule, Error>`
Returns the stored `VestingSchedule` record, or `ScheduleNotFound`.

### `schedule_count() -> u64`
Returns the total number of schedules created so far.

## Vesting Math

For a timestamp `t`:

- If `t < start + cliff`: `0`.
- If `t >= start + duration`: `total` (zero dust at completion).
- Otherwise, with `elapsed = t - start`:
  `total = q * duration + r` → `q * elapsed + (r * elapsed) / duration` (computed in `u128`), avoiding intermediate overflow while using exact integer floor arithmetic.

## Errors

| Code | Name | Meaning |
| --- | --- | --- |
| `1` | `InvalidAmount` | `total` is zero or negative. |
| `2` | `InvalidSchedule` | `duration == 0`, `cliff > duration`, or `start + duration` overflows `u64`. |
| `3` | `ScheduleNotFound` | No schedule exists for the given ID. |
| `4` | `NothingToClaim` | No vested tokens are available to claim. |
| `5` | `NotRevocable` | Schedule was created with `revocable = false`. |
| `6` | `AlreadyRevoked` | Schedule has already been revoked. |
| `7` | `CounterOverflow` | Schedule ID counter reached `u64::MAX`. |

## Events

Every state-changing call emits a Soroban `#[contractevent]`:

- `ScheduleCreated` (topics: `id`, `grantor`, `beneficiary`; data: `token`, `total`, `start`, `cliff`, `duration`, `revocable`)
- `TokensClaimed` (topics: `id`, `beneficiary`; data: `token`, `amount`, `total_claimed`)
- `ScheduleRevoked` (topics: `id`, `grantor`; data: `token`, `vested_at_revoke`, `refunded`)

## Storage & TTLs

- `DataKey::Counter` is stored in **instance** storage.
- `DataKey::Schedule(id)` is stored in **persistent** storage.
- Every write extends TTLs with a threshold of 30 days (`518,400` ledgers) and an extend-to target of 120 days (`2,073,600` ledgers).

## Development & Verification

Run all commands from inside `linear_vesting/`:

```sh
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32v1-none --release
```

The compiled WASM is written to:
`target/wasm32v1-none/release/linear_vesting.wasm`

## Testnet Deployment (`stellar` CLI)

1. Copy `.env.example` to `.env` (never commit real secrets) and fill in your placeholders.
2. Create and fund a testnet identity:
   ```sh
   stellar keys generate --global grantor --network testnet
   stellar keys fund grantor --network testnet
   ```
3. Build and deploy:
   ```sh
   cargo build --target wasm32v1-none --release
   stellar contract deploy \
     --wasm target/wasm32v1-none/release/linear_vesting.wasm \
     --source grantor \
     --network testnet
   ```
4. Example invocations (replace placeholders):
   ```sh
   # Create a revocable schedule with a 30-day cliff and 365-day duration
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --source grantor \
     --network testnet \
     -- create \
     --grantor <GRANTOR_ADDRESS> \
     --beneficiary <BENEFICIARY_ADDRESS> \
     --token <TOKEN_CONTRACT_ID> \
     --total 1000000000 \
     --start <START_UNIX_TIMESTAMP> \
     --cliff 2592000 \
     --duration 31536000 \
     --revocable true

   # Inspect vested and claimable amounts
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --network testnet \
     -- claimable_amount \
     --id 1

   # Claim vested tokens (as beneficiary)
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --source beneficiary \
     --network testnet \
     -- claim \
     --id 1

   # Revoke a revocable schedule (as grantor)
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --source grantor \
     --network testnet \
     -- revoke \
     --id 1
   ```
