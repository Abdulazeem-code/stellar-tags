# Resolve Stellar Tag GitHub Action

Resolves a [Stellar Tag](https://github.com/Abdulazeem-code/stellar-tags) (SEP-0002 federation address) to a Stellar `account-id` and optional `memo` / `memo-type`.

Designed as a building block for automated contributor bounty payouts (such as Drips-funded workflows). **No secrets or API tokens are required or logged.**

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `tag` | Yes | — | Stellar Tag to resolve (e.g. `alice*stellar-tags.onrender.com`). |
| `api-base-url` | No | `https://stellar-tags.onrender.com` | Base URL of the Stellar Tags API (public testnet deployment by default; `/api/v1` prefix is also supported). |

## Outputs

| Output | Description |
| --- | --- |
| `account-id` | Resolved Stellar public key (`G...` account ID). |
| `memo` | Optional memo returned by the federation server (empty string if none). |
| `memo-type` | Optional memo type (`text`, `id`, or `hash`; empty string if none). |

If the tag is unknown (`404`) or the API returns an error, the action fails with a clear error message.

## Usage & Self-Test Workflow

Add a workflow such as `.github/workflows/self-test-resolve-tag.yml` to test resolving a tag directly from GitHub Actions:

```yaml
name: Self-test Resolve Stellar Tag

on:
  workflow_dispatch:
    inputs:
      tag:
        description: 'Stellar Tag to resolve (e.g. alice*stellar-tags.onrender.com)'
        required: true
      api-base-url:
        description: 'Stellar Tags API base URL'
        required: false
        default: 'https://stellar-tags.onrender.com'

jobs:
  resolve:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Resolve Stellar Tag
        id: resolve
        uses: ./github-actions/resolve-tag
        with:
          tag: ${{ inputs.tag }}
          api-base-url: ${{ inputs.api-base-url }}

      - name: Verify resolved outputs
        env:
          ACCOUNT_ID: ${{ steps.resolve.outputs.account-id }}
          MEMO: ${{ steps.resolve.outputs.memo }}
          MEMO_TYPE: ${{ steps.resolve.outputs.memo-type }}
        run: |
          if [ -z "$ACCOUNT_ID" ]; then
            echo "Expected non-empty account-id output" >&2
            exit 1
          fi
          echo "Resolved account-id: $ACCOUNT_ID"
          echo "Resolved memo-type: ${MEMO_TYPE:-<none>}"
          echo "Resolved memo: ${MEMO:-<none>}"
```

## Local Development

Requires Node.js 20+.

```bash
cd github-actions/resolve-tag
npm install
npm test
npm run build
```

- `npm test` runs the unit test suite (`test/resolve.test.js`) using Node's built-in test runner and a mocked `fetch` implementation (no network calls).
- `npm run build` bundles `src/index.js` and its dependencies into `dist/index.js` using `@vercel/ncc`, so GitHub Actions can execute the action without running `npm install`.

### Running the Bundled Action Locally

No secrets are needed. You can optionally copy `.env.example` or pass GitHub Actions input environment variables directly:

```bash
INPUT_TAG="alice*stellar-tags.onrender.com" \
INPUT_API-BASE-URL="https://stellar-tags.onrender.com" \
node dist/index.js
```
