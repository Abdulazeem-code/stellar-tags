export type Sep7MemoType = "text" | "id" | "hash";
export interface BuildPayUriOptions {
  destination: string;
  amount?: string;
  assetCode?: string;
  assetIssuer?: string;
  memo?: string;
  memoType?: Sep7MemoType;
}
export interface ParsedPayUri {
  destination: string;
  amount?: string;
  assetCode?: string;
  assetIssuer?: string;
  memo?: string;
  memoType?: Sep7MemoType;
}

const BASE58 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
function validAddress(value: string): boolean {
  return /^G[A-Z0-9]{55}$/.test(value) && [...value].every((char) => BASE58.includes(char));
}
function validAmount(value: string): boolean {
  return /^\d+(?:\.\d{1,7})?$/.test(value) && Number(value) > 0;
}
function validateHash(value: string): string {
  if (!/^[0-9a-fA-F]{64}$/.test(value)) throw new Error("MEMO_HASH must be a 64-character hex string");
  const bytes = new Uint8Array(value.match(/.{2}/g)!.map((byte) => Number.parseInt(byte, 16)));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function buildPayUri(options: BuildPayUriOptions): string {
  if (!validAddress(options.destination)) throw new Error("destination must be a valid Stellar G... address");
  if (options.amount !== undefined && !validAmount(options.amount)) throw new Error("amount must be positive with at most 7 decimals");
  if (options.assetCode !== undefined) {
    if (!/^[A-Za-z0-9]{1,12}$/.test(options.assetCode)) throw new Error("asset code must contain 1 to 12 alphanumeric characters");
    if (!options.assetIssuer || !validAddress(options.assetIssuer)) throw new Error("asset issuer must be a valid Stellar G... address");
  }
  if (options.assetIssuer !== undefined && !options.assetCode) throw new Error("asset issuer requires asset code");
  if (options.memoType === "hash" && options.memo) {
    options = { ...options, memo: validateHash(options.memo) };
  }
  const params = new URLSearchParams({ destination: options.destination });
  if (options.amount) params.set("amount", options.amount);
  if (options.assetCode) params.set("asset_code", options.assetCode);
  if (options.assetIssuer) params.set("asset_issuer", options.assetIssuer);
  if (options.memo !== undefined) params.set("memo", options.memo);
  if (options.memoType) params.set("memo_type", options.memoType === "text" ? "MEMO_TEXT" : options.memoType === "id" ? "MEMO_ID" : "MEMO_HASH");
  return `web+stellar:pay?${params.toString()}`;
}

export function parsePayUri(uri: string): ParsedPayUri {
  if (!uri.startsWith("web+stellar:pay?")) throw new Error("invalid SEP-7 payment URI");
  const params = new URLSearchParams(uri.slice(uri.indexOf("?") + 1));
  const destination = params.get("destination");
  if (!destination || !validAddress(destination)) throw new Error("destination must be a valid Stellar G... address");
  const amount = params.get("amount") ?? undefined;
  if (amount !== undefined && !validAmount(amount)) throw new Error("amount must be positive with at most 7 decimals");
  const assetCode = params.get("asset_code") ?? undefined;
  const assetIssuer = params.get("asset_issuer") ?? undefined;
  if (assetCode && (!/^[A-Za-z0-9]{1,12}$/.test(assetCode) || !assetIssuer || !validAddress(assetIssuer))) throw new Error("invalid asset fields");
  if (!assetCode && assetIssuer) throw new Error("asset issuer requires asset code");
  const memo = params.get("memo") ?? undefined;
  const memoTypeValue = params.get("memo_type");
  const memoType = memoTypeValue === "MEMO_TEXT" ? "text" : memoTypeValue === "MEMO_ID" ? "id" : memoTypeValue === "MEMO_HASH" ? "hash" : undefined;
  if (memoTypeValue && !memoType) throw new Error("invalid memo type");
  return { destination, amount, assetCode, assetIssuer, memo, memoType };
}
