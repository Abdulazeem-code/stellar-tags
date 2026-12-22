# English Auction

A Soroban contract for token-priced English auctions with immediate outbid
refunds and anti-sniping.

## Functions

- `create(seller, token, reserve, min_increment_bps, end) -> u64`
- `bid(id, bidder, amount)`
- `settle(id)`
- `get(id) -> Option<Auction>`

## Errors

- `InvalidEnd`
- `InvalidIncrement`
- `CounterOverflow`
- `NotFound`
- `InvalidAmount`
- `AuctionEnded`
- `AlreadySettled`
- `TooLow`
- `ArithmeticOverflow`
- `TooEarly`

## Build and test

```bash
cd english_auction
cargo test
cargo clippy -- -D warnings
cargo fmt --check
cargo build --target wasm32-unknown-unknown --release
```

## Testnet deployment

```bash
stellar contract build
stellar contract deploy \
  --wasm target/wasm32-unknown-unknown/release/english_auction.wasm \
  --source-account <DEPLOYER_PUBLIC_KEY> \
  --network testnet
```
