# Resolve Stellar Tag GitHub Action

Resolves a Stellar Tag (`name*domain`) to a Stellar account public key (`G...`) and optional memo via SEP-0002 Federation.

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `tag` | Yes | — | Stellar Tag to resolve (e.g. `alice*stellar-tags.onrender.com`) |
| `api-base-url` | No | `https://stellar-tags.onrender.com` | Base URL of the Stellar Tags Federation server |

## Outputs

| Output | Description |
| --- | --- |
| `account-id` | Resolved Stellar public key (`G...`) |
| `memo` | Optional memo value (empty string if none) |
| `memo-type` | Optional memo type (`text`, `id`, `hash`, `return`) |

## Self-Test Workflow Example

```yaml
name: Resolve Tag Self-Test
on: [workflow_dispatch]

jobs:
  resolve:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Resolve Stellar Tag
        id: resolve
        uses: ./github-actions/resolve-tag
        with:
          tag: alice*stellar-tags.onrender.com
      - name: Print resolved address
        run: |
          echo "Account ID: \${{ steps.resolve.outputs.account-id }}"
          echo "Memo Type:  \${{ steps.resolve.outputs.memo-type }}"
          echo "Memo:       \${{ steps.resolve.outputs.memo }}"
```

## Local Development

```bash
cd github-actions/resolve-tag
npm install
npm test
npm run build
```
