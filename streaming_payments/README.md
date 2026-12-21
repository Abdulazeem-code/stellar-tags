# Streaming Payments

Standalone Soroban contract using `soroban-sdk = "27.0.1"`.

## Functions

- `create_stream(sender, recipient, token, rate_per_second, start, stop) -> u64`
- `withdraw(id, amount) -> i128`
- `cancel(id, caller) -> (recipient_amount, refunded)`
- `balance_of(id) -> (streamed, withdrawn, available, refundable)`

Integer arithmetic prevents rounding loss. Only the sender or recipient may cancel.

## Test

```bash
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32-unknown-unknown --release
```

## Testnet deploy

```bash
stellar contract build --release
stellar contract deploy --wasm target/wasm32-unknown-unknown/release/streaming_payments.wasm --network testnet --source-account <SECRET>
```
