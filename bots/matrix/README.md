# Stellar Tags Matrix Bot

A standalone Matrix bot built with Node.js 24 and [@vector-im/matrix-bot-sdk](https://github.com/vector-im/matrix-bot-sdk) for resolving Stellar Tags and sharing [SEP-0007](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0007.md) payment URIs, HTTPS pay links, and QR images directly in Matrix rooms.

## Features

- **`!stellartag resolve <tag>`**: Queries the Stellar Tags SEP-0002 federation endpoint (`GET /federation?q=<name*domain>&type=name`, or `type=id` when given a `G...` public key) and replies with the shortened address, full account ID, and memo.
- **`!stellartag pay <tag> <amount> [asset]`**: Resolves the tag and replies with:
  - A clickable HTTPS pay link (`/pay/<tag>?amount=...`)
  - A SEP-0007 `web+stellar:pay?...` payment URI (`MEMO_TEXT`, `MEMO_ID`, or base64 `MEMO_HASH`)
  - An uploaded PNG QR code (`m.image`) encoding the SEP-0007 URI
- **`!stellartag help`**: Displays available commands and usage examples.
- **Zero Key Custody**: Never stores, requests, or holds Stellar secret keys (`S...`) or signs transactions. Payers sign in their own Stellar wallet.
- **Testnet by Default**: Configured for the Stellar testnet deployment (`https://stellar-tags.onrender.com`).

---

## Prerequisites

- Node.js 24 or later (`@vector-im/matrix-bot-sdk` requires Node `>=24.0.0`)
- npm (or Docker)
- A dedicated Matrix bot account and access token

---

## 1. Registering a Matrix Bot Account

Create a dedicated account for your bot on a Matrix homeserver (such as `matrix.org` or a self-hosted Synapse/Conduit homeserver).

### Option A: Register via Element (public homeserver like `matrix.org`)

1. Open [Element Web](https://app.element.io) and click **Create Account**.
2. Select your homeserver (for example `matrix.org`).
3. Choose a bot username (for example `stellartags-bot`) and a strong password, and complete any homeserver registration checks.
4. Obtain a dedicated device `access_token` using the Matrix Client-Server `/_matrix/client/v3/login` API:

```bash
curl -sS -X POST "https://matrix.org/_matrix/client/v3/login" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "m.login.password",
    "identifier": { "type": "m.id.user", "user": "your_bot_username" },
    "password": "your_bot_password",
    "initial_device_display_name": "stellar-tags-matrix-bot"
  }'
```

5. Copy the `access_token` value from the JSON response for `MATRIX_ACCESS_TOKEN`. Keep this token secret and do not log out of that device session (logging out revokes the token).

### Option B: Register on a self-hosted Synapse homeserver

If you run your own Synapse instance, you can register the bot user with the Synapse admin CLI, then log in as above to retrieve an access token:

```bash
register_new_matrix_user -u stellartags-bot -p "choose_a_strong_password" -c /data/homeserver.yaml http://localhost:8008
```

### Inviting the bot to rooms

With `MATRIX_AUTOJOIN=true` (the default), the bot automatically accepts invites to unencrypted Matrix rooms. If you invite the bot to a room, make sure the room is unencrypted so the bot can read commands and upload QR images.

---

## 2. Configuration

Copy `.env.example` to `.env` inside `bots/matrix/`:

```bash
cd bots/matrix
cp .env.example .env
```

Edit `.env` with your Matrix credentials and Stellar Tags settings:

```env
MATRIX_HOMESERVER_URL=https://matrix.org
MATRIX_ACCESS_TOKEN=your_matrix_access_token_here
# MATRIX_USER_ID=@your_bot_username:matrix.org
MATRIX_STORAGE_PATH=./storage/matrix-bot.json
MATRIX_AUTOJOIN=true

STELLAR_TAGS_API_BASE=https://stellar-tags.onrender.com
# PAY_PAGE_URL=https://stellar-tags.onrender.com
STELLAR_TAGS_DOMAIN=stellar-tags.onrender.com
NETWORK=testnet
```

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `MATRIX_HOMESERVER_URL` | Yes | - | Homeserver base URL (for example `https://matrix.org`) |
| `MATRIX_ACCESS_TOKEN` | Yes | - | Access token for the bot account |
| `MATRIX_USER_ID` | No | Auto-detected | Bot `@user:server` ID (fetched via `/whoami` if omitted) |
| `MATRIX_STORAGE_PATH` | No | `./storage/matrix-bot.json` | JSON file path for sync token persistence, or `memory` |
| `MATRIX_AUTOJOIN` | No | `true` | Automatically accept room invites (`true` or `false`) |
| `STELLAR_TAGS_API_BASE` | No | `https://stellar-tags.onrender.com` | Stellar Tags API base URL |
| `PAY_PAGE_URL` | No | Origin of `STELLAR_TAGS_API_BASE` | Origin serving `/pay/<tag>` web payment links |
| `STELLAR_TAGS_DOMAIN` | No | Hostname of `STELLAR_TAGS_API_BASE` | Default domain appended to bare tags without `*` |
| `NETWORK` | No | `testnet` | Stellar network (`testnet` or `public`) |

---

## 3. Running Locally

Install dependencies, run the unit test suite (which uses mocked federation and a mocked Matrix client), and start the bot:

```bash
cd bots/matrix
npm ci
npm test
npm start
```

---

## 4. Running with Docker

Build the image from `bots/matrix/`:

```bash
cd bots/matrix
docker build -t stellar-tags-matrix-bot .
```

Run the container with your `.env` file and a named volume for sync-token persistence:

```bash
docker run -d \
  --name stellar-matrix-bot \
  --env-file .env \
  -v stellar-matrix-storage:/app/storage \
  --restart unless-stopped \
  stellar-tags-matrix-bot
```

Inspect logs:

```bash
docker logs -f stellar-matrix-bot
```

---

## 5. Commands in Matrix

### Resolve a Stellar Tag

```text
!stellartag resolve alice
!stellartag resolve alice*stellar-tags.onrender.com
!stellartag resolve GDQ4X7B2QWYRDB6S2Y5R6G6U4E6U6C7G6U6C7G6U6C7G6U6C7G6U6C7G
```

Replies with the resolved tag, shortened address, full `G...` account ID, optional memo (`memo` and `memo_type`), and configured network.

### Generate a Payment Link, SEP-7 URI, and QR Image

```text
!stellartag pay alice 10
!stellartag pay alice*stellar-tags.onrender.com 25.5 USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN
```

Replies with:
1. A formatted notice containing the amount, asset, shortened and full recipient address, optional memo, HTTPS pay link, and SEP-0007 `web+stellar:pay?...` URI.
2. An attached PNG QR code (`m.image`) encoding the SEP-0007 URI.

---

## Security

- **Never Holds Keys**: The bot never stores or handles Stellar secret keys (`S...`), seeds, or wallet signatures.
- **Notice Replies and Loop Prevention**: Replies are sent as `m.notice` and the bot ignores its own messages and non-text events.
- **Escaped Rich Replies**: Dynamic values (tags, memos, error messages) are HTML-escaped before building `formatted_body`.
