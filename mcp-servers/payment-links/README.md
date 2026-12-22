# Stellar Tags Payment Links MCP Server

Stdio MCP server for creating SEP-7 payment links and QR SVG files. It never holds keys or submits transactions.

```json
{
  "mcpServers": {
    "stellar-tags-payment-links": {
      "command": "node",
      "args": ["/absolute/path/mcp-servers/payment-links/dist/src/index.js"],
      "env": {
        "STELLAR_TAGS_API_URL": "https://stellar-tags.onrender.com"
      }
    }
  }
}
```

Build and run:

```bash
npm install
npm run build
npm start
```
