# Payment Splitter (`payment_splitter`)

A standalone Soroban contract that splits incoming payments between several
recipients by fixed shares, for revenue sharing between co-creators. An admin
creates a splitter with recipients and shares that can never change. Anyone
can pay any token into it, and each recipient pulls their own part.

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
- `src/lib.rs`: the contract, the share maths, errors and events.
- `src/test.rs`: unit tests for every function and every error path,
  including a 300-deposit run that checks no stroop is lost or overpaid.
- `.env.example`: placeholder values for the testnet commands below.

## How the split works (no stroop lost)

Each token is accounted for separately and cumulatively. At any time a
recipient may release

```
floor(total_received * shares / total_shares) - already_released
```

The rounding happens on the running total, not on each deposit. So a
remainder that is too small to pay today is not dropped: it stays in the
contract and is paid out once later deposits make it a whole stroop. As a
result:

- no recipient is ever paid more than their exact share,
- everything released plus the contract's balance always equals everything
  deposited,
- fewer than `recipient_count` stroops of a token are unassigned at any time.

The product is computed in a way that cannot overflow `i128`.

## Contract functions

### `create(admin, recipients: Vec<(Address, u32)>) -> Result<u64, Error>`

Creates a splitter with fixed `(address, shares)` pairs.

- Requires `admin` authorization. The admin is recorded as the creator.
  Shares are fixed, so the admin has no other powers.
- 1 to `MAX_RECIPIENTS` (20) recipients, each with shares greater than `0`,
  no address twice, and a share total that fits in `u32`.
- Emits `SplitterCreated` and returns the new splitter ID (starting at `1`).

### `deposit(id, from, token, amount: i128) -> Result<i128, Error>`

Moves `amount` of `token` from `from` into splitter `id`.

- Requires `from` authorization.
- `amount` must be greater than `0`. Any token can be deposited.
- Emits `PaymentDeposited` and returns the new total received for `token`.

### `release(id, recipient, token) -> Result<i128, Error>`

Pays `recipient` everything they are owed in `token` (pull payment).

- Requires the recipient's authorization. Outsiders, including the admin,
  cannot release for them, and addresses that are not recipients get
  `NotRecipient`.
- Emits `PaymentReleased` and returns the amount paid.

### `pending(id, recipient, token) -> Result<i128, Error>`

Returns what `recipient` could release in `token` right now.

### `released(id, recipient, token) -> Result<i128, Error>`

Returns the total of `token` already released to `recipient`.

### `total_received(id, token) -> Result<i128, Error>`

Returns the total of `token` ever deposited into the splitter.

### `get(id) -> Result<Splitter, Error>`

Returns the splitter: `admin`, `recipients` (address and shares) and
`total_shares`.

### `splitter_count() -> u64`

Returns the number of splitters created so far.

## Errors

| Code | Name | When |
| --- | --- | --- |
| `1` | `InvalidRecipients` | `recipients` is empty or has more than 20 entries. |
| `2` | `InvalidShares` | A recipient has `0` shares. |
| `3` | `DuplicateRecipient` | The same address appears twice. |
| `4` | `SharesOverflow` | The shares add up to more than `u32::MAX`. |
| `5` | `InvalidAmount` | A deposit amount is zero or negative. |
| `6` | `AmountOverflow` | The total received for a token would exceed `i128::MAX`. |
| `7` | `SplitterNotFound` | No splitter exists for the ID. |
| `8` | `NotRecipient` | The address is not a recipient of the splitter. |
| `9` | `NothingToRelease` | The recipient has nothing to release in that token. |
| `10` | `CounterOverflow` | The splitter ID counter reached `u64::MAX`. |

A call without the required signature fails with the host's auth error,
not with one of the codes above.

## Events

| Event | Topics | Data |
| --- | --- | --- |
| `SplitterCreated` | `id`, `admin` | `recipients`, `total_shares` |
| `PaymentDeposited` | `id`, `from`, `token` | `amount`, `total_received` |
| `PaymentReleased` | `id`, `recipient`, `token` | `amount`, `total_released` |

## Storage and TTLs

- The splitter ID counter lives in **instance** storage.
- **Persistent** entries: `Splitter(id)`, `Received(id, token)` and
  `Released(id, token, recipient)`.
- Every write extends the instance, the splitter and every entry it touches
  to 120 days (2,073,600 ledgers) once they drop below 30 days (518,400
  ledgers).

## Build and test

Run these from inside `payment_splitter/`:

```sh
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32v1-none --release
```

The contract is written to
`target/wasm32v1-none/release/payment_splitter.wasm`.

## Testnet deployment with the `stellar` CLI

Copy `.env.example` to `.env` if you want to keep your values somewhere. Never
commit real secret keys.

1. Create and fund three testnet identities:
   ```sh
   stellar keys generate admin --network testnet --fund
   stellar keys generate alice --network testnet --fund
   stellar keys generate bob --network testnet --fund
   ```
2. Build and deploy:
   ```sh
   cargo build --target wasm32v1-none --release
   stellar contract deploy \
     --wasm target/wasm32v1-none/release/payment_splitter.wasm \
     --source admin \
     --network testnet \
     --alias payment_splitter
   ```
3. Use native XLM (its Stellar Asset Contract) as the token:
   ```sh
   TOKEN=$(stellar contract id asset --asset native --network testnet)
   ```
4. Create a splitter that gives Alice 3 shares and Bob 7:
   ```sh
   stellar contract invoke --id payment_splitter --source admin --network testnet \
     -- create \
     --admin $(stellar keys address admin) \
     --recipients "[[\"$(stellar keys address alice)\", 3], [\"$(stellar keys address bob)\", 7]]"
   ```
   The call prints the splitter ID, `1` for the first splitter.
5. Pay 10 XLM (in stroops) into it, then check Alice's part:
   ```sh
   stellar contract invoke --id payment_splitter --source admin --network testnet \
     -- deposit --id 1 --from $(stellar keys address admin) --token $TOKEN --amount 100000000

   stellar contract invoke --id payment_splitter --source alice --network testnet \
     -- pending --id 1 --recipient $(stellar keys address alice) --token $TOKEN
   ```
6. Each recipient releases their own part:
   ```sh
   stellar contract invoke --id payment_splitter --source alice --network testnet \
     -- release --id 1 --recipient $(stellar keys address alice) --token $TOKEN

   stellar contract invoke --id payment_splitter --source bob --network testnet \
     -- release --id 1 --recipient $(stellar keys address bob) --token $TOKEN
   ```
