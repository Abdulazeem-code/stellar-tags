# Stellar Tags Raycast Extension

Look up [Stellar Tags](https://github.com/Abdulazeem-code/stellar-tags) from your desktop, inspect resolved `G...` addresses and memos, and generate shareable HTTPS pay links and SEP-0007 (`web+stellar:pay`) URIs.

**Public testnet API only — no secret keys, API tokens, or account credentials are required.**

## Commands

### 1. Resolve Stellar Tag

Resolves a Stellar Tag (`alice` or `alice*stellar-tags.onrender.com`) via SEP-0002 federation (`GET /federation?q=<tag>&type=name`), or reverse-looks up a 56-character Stellar public key (`G...`) via `GET /lookup?address=<G...>` and `GET /federation?q=<G...>&type=id`.

- Shows the resolved Stellar Account ID (`G...`), optional memo, and memo type (`text`, `id`, `hash`).
- Includes one-keystroke copy actions: **Copy Address**, **Copy Memo** (when present), **Copy Stellar Tag**, and **Copy Resolution JSON**.
- Lets you jump directly into **Create Pay Link** with the resolved tag pre-filled, open the account on Stellar Expert (Testnet), or inspect `/.well-known/stellar.toml` (`FEDERATION_SERVER`).
- Keeps your last 10 lookups locally in Raycast `LocalStorage` with quick remove and clear actions.

![Resolve Stellar Tag command view](metadata/resolve-stellar-tag.png)

### 2. Create Pay Link

A keyboard-friendly form for **Stellar Tag** (or `G...` address), **Amount**, **Asset** (`XLM` or `CODE:ISSUER`), and optional **Memo** / **Memo Type**.

- Resolves the recipient tag via the public Stellar Tags API (`GET /federation` or `GET /lookup`) without requiring any secret key.
- Validates Stellar amounts (positive decimal, up to 7 decimal places), StrKey `G...` issuer checksums, and memo length/format rules.
- Builds both:
  - **HTTPS Pay Link**: `https://stellar-tags.vercel.app/pay/<localTag>?amount=...&asset=...&memo=...&memoType=...`
  - **SEP-7 URI**: `web+stellar:pay?destination=<G...>&amount=...&asset_code=...&asset_issuer=...&memo=...&memo_type=...`
- Copies your selected format (`Pay Link`, `SEP-7 URI`, or both) directly to the clipboard and opens a summary view with copy and browser/wallet actions.

![Create Pay Link form view](metadata/create-pay-link-form.png)

![Pay Link and SEP-7 URI result view](metadata/pay-link-result.png)

## Preferences

All preferences are optional and ship with testnet defaults:

| Preference | Default | Description |
| --- | --- | --- |
| `apiBaseUrl` | `https://stellar-tags.onrender.com` | Stellar Tags API base URL (`/api/v1` prefixes are also supported). |
| `payPageBaseUrl` | `https://stellar-tags.vercel.app` | Payment dashboard origin used for shareable HTTPS pay links. |
| `defaultDomain` | *(empty)* | Optional federation domain appended to bare tags without `*domain`. Leave blank to let the API resolve its default domain. |

## Setup & Verification

Requires **Node.js 22+**.

```bash
cd integrations/raycast
npm install
npm run lint
npm run build
npm test
```

What each script does:

- `npm run lint`: runs ESLint (`@raycast/eslint-config`) and Prettier formatting checks across `src/**` and `test/**`.
- `npm run lint:ray`: runs `ray lint` for full Raycast Store manifest, icon (`512x512`), screenshot (`2000x1250`), and remote `raycast.com` author handle validation (requires a registered Raycast username in `package.json` `"author"` before Store submission).
- `npm run build`: runs `ray build -e dist` (generates `raycast-env.d.ts`, bundles `src/resolve-tag.tsx` and `src/create-pay-link.tsx` with `esbuild`, and runs `tsc --noEmit`).
- `npm test`: compiles the TypeScript test suite (`tsconfig.test.json`) and runs unit tests (`test/links.test.ts` and `test/api.test.ts`) using Node's built-in test runner with mocked `fetch` (no network calls required).

### Running Locally in Raycast

With the [Raycast](https://www.raycast.com) desktop app installed, import and hot-reload the extension locally:

```bash
cd integrations/raycast
npm install
npm run dev
```

No `.env` file or API keys are needed. See [.env.example](./.env.example) for optional placeholder reference variables matching the extension preferences.
