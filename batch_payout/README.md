# Batch Payout

A Soroban contract that transfers one token to up to 50 recipients in one call.
Each transfer is attempted independently, so a failed recipient does not abort
the remaining payments.

## Functions

- `pay_all(from, token, payments) -> Vec<bool>`: requires `from` authorization,
  rejects empty or over-50 lists, rejects non-positive or overflowing totals,
  and checks the sender's token balance before any transfer. The returned
  booleans correspond to the input payment order.

## Errors

- `EmptyPayments`
- `TooManyPayments`
- `InvalidAmount`
- `AmountOverflow`
- `InsufficientBalance`

## Build and test

```bash
cd batch_payout
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32-unknown-unknown --release
```

## Testnet deployment

```bash
stellar contract build
stellar contract deploy \
  --wasm target/wasm32-unknown-unknown/release/batch_payout.wasm \
  --source-account <DEPLOYER_PUBLIC_KEY> \
  --network testnet
```
