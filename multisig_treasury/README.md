# Multisig Treasury

A Soroban M-of-N treasury that approves token transfers and signer-set changes
through threshold proposals.

## Functions

- `init(signers, threshold)`
- `propose(proposer, token, to, amount, expires) -> u64`
- `propose_change(proposer, signers, threshold, expires) -> u64`
- `approve(id, signer)`
- `execute(id)`
- `get(id) -> Option<Proposal>`
- `get_signers() -> Vec<Address>`
- `get_threshold() -> u32`

## Errors

- `AlreadyInitialized`
- `InvalidSigners`
- `InvalidThreshold`
- `DuplicateSigner`
- `Unauthorized`
- `InvalidAmount`
- `InvalidExpiry`
- `CounterOverflow`
- `NotFound`
- `AlreadyExecuted`
- `Expired`
- `DuplicateApproval`
- `ThresholdNotReached`

## Build and test

```bash
cd multisig_treasury
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32-unknown-unknown --release
```

## Testnet deployment

```bash
stellar contract build
stellar contract deploy \
  --wasm target/wasm32-unknown-unknown/release/multisig_treasury.wasm \
  --source-account <DEPLOYER_PUBLIC_KEY> \
  --network testnet
```
