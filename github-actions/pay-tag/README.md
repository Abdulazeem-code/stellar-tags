# Pay Stellar Tag GitHub Action

Sends a classic Stellar payment (testnet by default) to a [Stellar Tag](https://github.com/Abdulazeem-code/stellar-tags) or a Stellar public key (`G...`).

- Resolves Stellar Tags automatically via SEP-0002 federation (`GET /federation?q=<tag>&type=name`), or accepts a `G...` public key directly.
- Reads the sender's Stellar secret key **only** from an environment variable named by `secret-env` (never from an action input), masks it immediately with `core.setSecret`, and never logs or outputs it.
- Refuses to submit to `network: public` unless `confirm-mainnet: true` is explicitly set.

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `to` | Yes | — | Recipient Stellar Tag (e.g. `alice*stellar-tags.onrender.com`) or `G...` address. |
| `amount` | Yes | — | Positive decimal payment amount (up to 7 decimal places). |
| `asset` | No | `XLM` | `XLM` (native) or `CODE:ISSUER` for an issued asset. |
| `memo` | No | `""` | Optional text memo (max 28 UTF-8 bytes). Overrides any memo returned by federation. |
| `network` | No | `testnet` | Target Stellar network: `testnet` or `public`. |
| `confirm-mainnet` | No | `false` | Must be `true` when `network` is `public`. |
| `secret-env` | No | `PAYOUT_SECRET` | Name of the environment variable holding the sender's Stellar secret key (`S...`). |
| `api-base-url` | No | `https://stellar-tags.onrender.com` | Base URL of the Stellar Tags API for tag resolution. |
| `horizon-url` | No | `""` | Optional Horizon server URL override. |

## Outputs

| Output | Description |
| --- | --- |
| `transaction-hash` | Hash of the submitted Stellar transaction. |
| `destination` | Resolved Stellar public key (`G...`) that received the payment. |

## "Pay on Merge" Workflow Example (Testnet)

Store a funded **Stellar testnet** secret key in your repository secrets as `PAYOUT_SECRET`, and trigger payouts when a pull request with a `bounty` label is merged (expecting a line like `Stellar-Tag: alice*stellar-tags.onrender.com` in the PR description):

```yaml
name: Pay Contributor on PR Merge (Testnet)

on:
  pull_request:
    types: [closed]

permissions:
  contents: read
  pull-requests: write

jobs:
  payout:
    if: github.event.pull_request.merged == true && contains(github.event.pull_request.labels.*.name, 'bounty')
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Extract contributor Stellar Tag from PR body
        id: extract
        env:
          PR_BODY: ${{ github.event.pull_request.body }}
        run: |
          TAG=$(printf '%s\n' "$PR_BODY" | sed -n 's/^Stellar-Tag:[[:space:]]*//p' | head -n 1 | tr -d '\r')
          if [ -z "$TAG" ]; then
            echo "No 'Stellar-Tag:' line found in PR body." >&2
            exit 1
          fi
          echo "tag=$TAG" >> "$GITHUB_OUTPUT"

      - name: Send testnet bounty payout
        id: pay
        uses: ./github-actions/pay-tag
        env:
          PAYOUT_SECRET: ${{ secrets.PAYOUT_SECRET }}
        with:
          to: ${{ steps.extract.outputs.tag }}
          amount: '25'
          asset: 'XLM'
          memo: 'PR #${{ github.event.pull_request.number }}'
          network: 'testnet'
          secret-env: 'PAYOUT_SECRET'

      - name: Comment transaction hash on PR
        uses: actions/github-script@v7
        with:
          script: |
            await github.rest.issues.createComment({
              owner: context.repo.owner,
              repo: context.repo.repo,
              issue_number: context.issue.number,
              body: `Testnet bounty sent to \`${{ steps.pay.outputs.destination }}\`!\n\nTransaction hash: \`${{ steps.pay.outputs.transaction-hash }}\``
            });
```

> **Mainnet safety**: To submit on Stellar public network, set `network: public` **and** `confirm-mainnet: true`. Without `confirm-mainnet: true`, the action fails immediately before loading accounts or signing.

## Local Development

Requires Node.js 20+.

```bash
cd github-actions/pay-tag
npm install
npm test
npm run build
```

- `npm test` runs the unit test suite (`test/pay.test.js`) with mocked Horizon and federation responses (no network calls or real keys required) and verifies that secrets are masked and never leaked in logs or outputs.
- `npm run build` bundles `src/index.js` and its dependencies into `dist/index.js` using `@vercel/ncc` so GitHub Actions runs without `npm install`.

See [.env.example](./.env.example) for the placeholder environment variables used when invoking `node dist/index.js` locally against testnet.
