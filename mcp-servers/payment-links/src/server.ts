import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import QRCode from "qrcode";

export interface PaymentLinksOptions {
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
}

function validAddress(address: string): boolean {
  return /^G[A-Z2-7]{55}$/.test(address);
}

export async function resolveDestination(input: string, apiBaseUrl: string, fetchImpl: typeof fetch): Promise<string> {
  if (validAddress(input)) return input;
  const normalized = input.includes("*") ? input : `${input}*stellar-tags.org`;
  const response = await fetchImpl(`${apiBaseUrl.replace(/\/$/, "")}/federation?q=${encodeURIComponent(normalized)}&type=name`);
  if (!response.ok) throw new Error(`tag resolution failed: ${response.status}`);
  const data = await response.json() as { account_id?: string };
  if (!data.account_id || !validAddress(data.account_id)) throw new Error("tag resolution returned no valid account");
  return data.account_id;
}

export function createPaymentUri(destination: string, amount: string, asset = "XLM", memo?: string, memoType?: string): string {
  if (!validAddress(destination)) throw new Error("destination must be a valid Stellar address");
  if (!/^\d+(?:\.\d{1,7})?$/.test(amount) || Number(amount) <= 0) throw new Error("amount must be positive with at most 7 decimals");
  if (asset !== "XLM" && !/^[A-Za-z0-9]{1,12}:[G][A-Z2-7]{55}$/.test(asset)) throw new Error("asset must be XLM or CODE:ISSUER");
  const params = new URLSearchParams({ destination, amount });
  if (asset !== "XLM") {
    const [assetCode, assetIssuer] = asset.split(":");
    params.set("asset_code", assetCode);
    params.set("asset_issuer", assetIssuer);
  }
  if (memo !== undefined) params.set("memo", memo);
  if (memoType) params.set("memo_type", memoType);
  return `web+stellar:pay?${params.toString()}`;
}

export function createPaymentLinksServer(options: PaymentLinksOptions = {}): McpServer {
  const apiBaseUrl = options.apiBaseUrl ?? "https://stellar-tags.onrender.com";
  const fetchImpl = options.fetchImpl ?? fetch;
  const server = new McpServer({ name: "stellar-tags-payment-links", version: "0.1.0" });
  server.tool(
    "create_pay_link",
    "Create a SEP-7 payment URI and dashboard link without signing or submitting",
    {
      destination: z.string(),
      amount: z.string(),
      asset: z.string().optional(),
      memo: z.string().optional(),
      memoType: z.enum(["MEMO_TEXT", "MEMO_ID", "MEMO_HASH"]).optional(),
    },
    async ({ destination, amount, asset, memo, memoType }) => {
      const resolved = await resolveDestination(destination, apiBaseUrl, fetchImpl);
      const uri = createPaymentUri(resolved, amount, asset ?? "XLM", memo, memoType);
      const dashboardTag = destination.includes("*") ? destination.split("*")[0] : destination;
      const dashboard = `${apiBaseUrl.replace(/\/$/, "")}/pay/${encodeURIComponent(dashboardTag)}?amount=${encodeURIComponent(amount)}${asset && asset !== "XLM" ? `&asset=${encodeURIComponent(asset)}` : ""}`;
      return { content: [{ type: "text", text: JSON.stringify({ sep7: uri, dashboard }) }] };
    },
  );
  server.tool(
    "create_pay_qr",
    "Create an SVG QR code for a SEP-7 payment URI",
    {
      destination: z.string(),
      amount: z.string(),
      asset: z.string().optional(),
      memo: z.string().optional(),
      memoType: z.enum(["MEMO_TEXT", "MEMO_ID", "MEMO_HASH"]).optional(),
    },
    async ({ destination, amount, asset, memo, memoType }) => {
      const resolved = await resolveDestination(destination, apiBaseUrl, fetchImpl);
      const uri = createPaymentUri(resolved, amount, asset ?? "XLM", memo, memoType);
      const svg = await QRCode.toString(uri, { type: "svg", width: 320, margin: 2 });
      return { content: [{ type: "text", text: svg }] };
    },
  );
  return server;
}
