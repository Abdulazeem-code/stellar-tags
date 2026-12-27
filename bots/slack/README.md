# Stellar Tags Slack Bot

## Create the Slack app

1. Create a Slack app and import `manifest.json`.
2. Add Socket Mode and create an app-level token with `connections:write`.
3. Install the app to your workspace.
4. Copy `.env.example` to `.env` and replace placeholders.

## Run locally

```bash
cd bots/slack
npm install
npm start
```

Set `SOCKET_MODE=true` for local development.

## Run with Docker

```bash
docker build -t stellar-tags-slack bots/slack
docker run --env-file bots/slack/.env stellar-tags-slack
```

Commands:

- `/stellartag resolve alice*stellar-tags.org`
- `/stellartag pay alice*stellar-tags.org 12.5 XLM`
