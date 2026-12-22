# Invoice Registry

A Soroban contract that records invoices, transfers the exact amount on payment,
and indexes invoices by issuer.

## Functions

- `create_invoice(issuer, payer, token, amount, due, reference) -> u64`
- `pay(id, from)`
- `void(id, issuer)`
- `get(id) -> Option<Invoice>`
- `list_by_issuer(issuer, cursor, limit) -> Vec<Invoice>`

## Errors

- `InvalidAmount`
- `InvalidLimit`
- `CounterOverflow`
- `NotFound`
- `WrongPayer`
- `AlreadyPaid`
- `AlreadyVoided`
- `Unauthorized`

## Build and test

```bash
cd invoice_registry
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32-unknown-unknown --release
```

## Testnet deployment

```bash
stellar contract build
stellar contract deploy \
  --wasm target/wasm32-unknown-unknown/release/invoice_registry.wasm \
  --source-account <DEPLOYER_PUBLIC_KEY> \
  --network testnet
```
