# Stellar Tags Rust Federation Client

Async Rust client crate for [Stellar Tags](https://stellar-tags.onrender.com) federation (`SEP-0002`), reverse address lookup, and `stellar.toml` (`SEP-0001`) discovery.

- Uses `reqwest` with `rustls-tls` (no OpenSSL system dependency) and `serde`.
- Typed `thiserror` error enum (`Error`) distinguishing 404 `NotFound`, structured `Api` (including 5xx) errors, invalid TOML, and missing `FEDERATION_SERVER`.
- Standalone Cargo workspace (`[workspace]` in `Cargo.toml`) so it builds independently of the repository root workspace.

## Requirements

- Rust 1.75+ (edition 2021)

## Installation

Add the crate to your `Cargo.toml`:

```toml
[dependencies]
stellar-tags-federation = { git = "https://github.com/Abdulazeem-code/stellar-tags", package = "stellar-tags-federation" }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Usage

Copy `.env.example` if you want to override the testnet base URL:

```bash
cp .env.example .env
```

```rust
use stellar_tags_federation::{Error, FederationClient, DEFAULT_BASE_URL};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let base_url =
        std::env::var("STELLAR_TAGS_API_URL").unwrap_or_else(|_| DEFAULT_BASE_URL.to_string());
    let client = FederationClient::new(&base_url)?;

    // 1. Discover FEDERATION_SERVER from /.well-known/stellar.toml
    let fed_server = client.discover_federation_server(&base_url).await?;
    println!("Federation server: {fed_server}");

    // 2. Resolve a Stellar Tag (SEP-0002 type=name)
    match client.resolve_tag("alice*stellartags.xyz").await {
        Ok(record) => {
            println!("{} -> {}", record.stellar_address, record.account_id);
            if let Some(memo) = record.memo {
                println!("Memo ({:?}): {memo}", record.memo_type);
            }
        }
        Err(Error::NotFound { resource, .. }) => {
            println!("Tag {resource} is not registered");
        }
        Err(err) => return Err(err.into()),
    }

    // 3. Look up the primary tag for a Stellar address
    let lookup = client
        .lookup_address("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7")
        .await?;
    println!("Primary tag: {}", lookup.username);

    Ok(())
}
```

Top-level convenience functions `resolve_tag`, `lookup_address`, and `discover_federation_server` are also exported for one-off calls against `DEFAULT_BASE_URL`.

## Development & Verification

```bash
cd sdks/rust-federation
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```
