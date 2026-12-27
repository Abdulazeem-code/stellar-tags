# Allowance Wallet

Standalone Soroban contract using `soroban-sdk = "27.0.1"`.

## Functions

- `create(owner, spender, token, daily_limit) -> u64`
- `spend(id, to, amount)`
- `set_limit(id, daily_limit)`
- `pause(id)`, `unpause(id)`
- `owner_withdraw(id, to, amount)`

Errors: `InvalidLimit`, `NotFound`, `Unauthorized`, `Paused`, `LimitExceeded`, `InvalidAmount`.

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
stellar contract deploy --wasm target/wasm32-unknown-unknown/release/allowance_wallet.wasm --network testnet --source-account <SECRET>
```
