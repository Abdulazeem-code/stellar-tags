# CSV Payouts

Node CLI that resolves Stellar Tags federation names and prepares or submits
batched Stellar payments from a CSV spreadsheet.

## Requirements

- Node.js 20 or newer
- Testnet account secret for real testnet runs
- A public Stellar account secret and explicit `--yes` for public-network runs

## Setup

```bash
cd tools/csv-payouts
cp .env.example .env
npm install
```

Never put a real secret in `.env.example`, command arguments, or version control.
For real runs, export it only through the environment:

```bash
export STELLAR_SECRET_KEY="S..."
```

On Windows PowerShell:

```powershell
$env:STELLAR_SECRET_KEY="S..."
```

## CSV format

```csv
tag_or_address,amount,asset,memo
alice*example.com,2.5,XLM,thank-you
GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF,10,USDC:GISSUER,invoice-42
```

`asset` is `XLM` or a Stellar asset code for native XLM payments. Federation
names are resolved through Stellar Tags. Direct public keys are used unchanged.

## Dry run

```bash
npm start -- payouts.csv --dry-run
```

The dry run prints resolved destinations and totals without submitting a
transaction or requiring `STELLAR_SECRET_KEY`.

## Real testnet run

```bash
npm start -- payouts.csv --network testnet
```

Testnet is the default network. Real payouts are split into transactions of at
most 100 payment operations.

## Public network

```bash
npm start -- payouts.csv --network public --yes
```

Public-network runs require `--yes` before the CLI proceeds.

## Results CSV

Real runs write `payout-results.csv` beside the input CSV, or to `--output`:

```bash
npm start -- payouts.csv --network testnet --output testnet-results.csv
```

The results file contains each resolved address, status, transaction hash, and
row error. Unknown tags do not stop other rows.

## Tests

```bash
npm test
```
