# Arbiter Escrow

Standalone Soroban 2-of-3 escrow using `soroban-sdk = "27.0.1"`.

## Functions

- `create(buyer, seller, arbiter, token, amount, timeout) -> u64`
- `approve_release(id, who) -> bool`
- `approve_refund(id, who) -> bool`
- `reclaim(id)`

Any two matching buyer/seller/arbiter votes settle the escrow. Before timeout, only buyers can reclaim via the timeout path.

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
stellar contract deploy --wasm target/wasm32-unknown-unknown/release/arbiter_escrow.wasm --network testnet --source-account <SECRET>
```
