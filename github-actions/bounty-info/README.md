# Read PR Bounty Info GitHub Action

Reads bounty payout metadata from a GitHub `pull_request` event payload:

- **Amount**: from a `bounty:<amount>` label (positive decimal, up to 7 decimal places).
- **Asset**: from an optional `bounty-asset:<CODE>` label (defaults to `XLM`).
- **Payee Tag**: from a `Stellar Tag: <name*domain>` line in the PR body, falling back to the PR author's GitHub login in an optional repository mapping file (`.github/stellar-tags.json`).

This action is strictly read-only — it **never submits payments** and requires **no secrets**.

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `mapping-file` | No | `.github/stellar-tags.json` | Optional JSON file mapping GitHub logins to Stellar Tags (`{ "github-login": "tag" }`). |
| `default-asset` | No | `XLM` | Default asset code when no `bounty-asset:<CODE>` label is present. |
| `event-path` | No | `""` | Optional override for `GITHUB_EVENT_PATH`. |

## Outputs

| Output | Description |
| --- | --- |
| `amount` | Bounty amount parsed from `bounty:<amount>` (empty if missing/invalid). |
| `asset` | Asset code from `bounty-asset:<CODE>` or `default-asset` (empty if missing/invalid). |
| `tag` | Payee Stellar Tag from the PR body or mapping file fallback (empty if missing/invalid). |
| `found` | `"true"` if a valid amount, asset, and payee tag were found; otherwise `"false"`. |

## Optional Mapping File (`.github/stellar-tags.json`)

Contributors who prefer not to paste their tag in every PR body can be listed in `.github/stellar-tags.json`:

```json
{
  "alice-dev": "alice*stellar-tags.onrender.com",
  "bob-dev": "bob*stellar-tags.onrender.com"
}
```

If a PR body contains a `Stellar Tag: <tag>` line, it takes precedence over `.github/stellar-tags.json`.

## Usage Example

```yaml
name: Read PR Bounty Info

on:
  pull_request:
    types: [closed]

jobs:
  bounty:
    if: github.event.pull_request.merged == true
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Read bounty details
        id: bounty
        uses: ./github-actions/bounty-info

      - name: Print parsed bounty
        if: steps.bounty.outputs.found == 'true'
        run: |
          echo "Pay ${{ steps.bounty.outputs.amount }} ${{ steps.bounty.outputs.asset }} to ${{ steps.bounty.outputs.tag }}"
```

## Local Development

Requires Node.js 20+.

```bash
cd github-actions/bounty-info
npm install
npm test
npm run build
```

- `npm test` runs the unit test suite (`test/bounty.test.js`) over sample event payloads (label present/missing, body tag, mapping file fallback, and malformed values).
- `npm run build` bundles `src/index.js` and its dependencies into `dist/index.js` with `@vercel/ncc` so GitHub Actions runs without `npm install`.

See [.env.example](./.env.example) for local environment variable placeholders.
