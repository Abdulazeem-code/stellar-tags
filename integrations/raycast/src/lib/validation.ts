const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STELLAR_PUBKEY_RE = /^G[A-Z2-7]{55}$/;
const AMOUNT_RE = /^\d+(?:\.\d{1,7})?$/;
const ASSET_CODE_RE = /^[A-Za-z0-9]{1,12}$/;
const MEMO_ID_RE = /^\d+$/;
const MEMO_HASH_RE = /^[0-9a-fA-F]{64}$/;
const MAX_UINT64 = 18446744073709551615n;

export type MemoType = "text" | "id" | "hash";

export interface ParsedAsset {
  code: string;
  issuer?: string;
}

function crc16XModem(bytes: number[]): number {
  let crc = 0;
  for (const byte of bytes) {
    let code = (crc >>> 8) & 0xff;
    code ^= byte & 0xff;
    code ^= code >>> 4;
    crc = (crc << 8) & 0xffff;
    crc ^= code;
    code = (code << 5) & 0xffff;
    crc ^= code;
    code = (code << 7) & 0xffff;
    crc ^= code;
  }
  return crc;
}

/**
 * Validates a 56-character Stellar Ed25519 public key (`G...`) including its
 * StrKey version byte and CRC16-XModem checksum.
 */
export function isValidStellarPublicKey(value: string): boolean {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (!STELLAR_PUBKEY_RE.test(trimmed)) {
    return false;
  }

  const decoded: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of trimmed) {
    const val = BASE32_ALPHABET.indexOf(ch);
    if (val === -1) {
      return false;
    }
    buffer = (buffer << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      decoded.push((buffer >>> bits) & 0xff);
    }
  }

  if (bits > 0 || decoded.length !== 35) {
    return false;
  }
  // Version byte for Ed25519 public key is 6 << 3 = 48 ('G').
  if (decoded[0] !== 6 << 3) {
    return false;
  }

  const payload = decoded.slice(0, 33);
  const checksum = decoded[33] | (decoded[34] << 8);
  return crc16XModem(payload) === checksum;
}

/**
 * Normalizes and validates a Stellar Tag (`name` or `name*domain`).
 * When `defaultDomain` is provided and the input has no `*`, appends `*<defaultDomain>`.
 */
export function normalizeStellarTag(rawTag: string, defaultDomain = ""): string {
  if (typeof rawTag !== "string") {
    throw new Error("Stellar Tag must be a non-empty string.");
  }
  const trimmed = rawTag.trim().toLowerCase();
  if (!trimmed) {
    throw new Error("Stellar Tag is required.");
  }
  if (/\s/.test(trimmed)) {
    throw new Error("Stellar Tag cannot contain whitespace.");
  }

  if (trimmed.includes("*")) {
    const parts = trimmed.split("*");
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new Error("Stellar Tag must be in <name> or <name>*<domain> format.");
    }
    const [local, domain] = parts;
    if (/[/?#]/.test(local) || /[/?#]/.test(domain)) {
      throw new Error("Stellar Tag contains invalid URL characters.");
    }
    return `${local}*${domain}`;
  }

  if (/[/?#]/.test(trimmed)) {
    throw new Error("Stellar Tag contains invalid URL characters.");
  }

  const cleanDomain = defaultDomain.trim().toLowerCase();
  return cleanDomain ? `${trimmed}*${cleanDomain}` : trimmed;
}

/**
 * Extracts the local tag name before `*domain` for `/pay/<localTag>` URLs.
 */
export function extractLocalTag(rawTag: string): string {
  const normalized = normalizeStellarTag(rawTag);
  return normalized.split("*")[0];
}

/**
 * Validates a positive Stellar decimal amount with at most 7 decimal places.
 */
export function validateAmount(amount: string): string {
  if (typeof amount !== "string") {
    throw new Error("Amount must be a decimal string.");
  }
  const trimmed = amount.trim();
  if (!trimmed || !AMOUNT_RE.test(trimmed)) {
    throw new Error("Amount must be a positive decimal with at most 7 decimal places.");
  }
  if (!/[1-9]/.test(trimmed)) {
    throw new Error("Amount must be greater than zero.");
  }
  return trimmed;
}

/**
 * Normalizes and validates an asset string (`XLM`, `native`, or `CODE:G...`).
 */
export function normalizeAsset(asset?: string): string {
  if (asset === undefined || asset === null || asset.trim() === "") {
    return "XLM";
  }
  const trimmed = asset.trim();
  if (trimmed.toUpperCase() === "XLM" || trimmed.toLowerCase() === "native") {
    return "XLM";
  }

  const parts = trimmed.split(":");
  if (parts.length !== 2) {
    throw new Error("Asset must be XLM or CODE:ISSUER.");
  }
  const [rawCode, rawIssuer] = parts;
  const code = rawCode.trim();
  const issuer = rawIssuer.trim().toUpperCase();

  if (!ASSET_CODE_RE.test(code)) {
    throw new Error("Asset code must be 1 to 12 alphanumeric characters.");
  }
  if (!isValidStellarPublicKey(issuer)) {
    throw new Error("Asset issuer must be a valid Stellar public key (G...).");
  }
  return `${code}:${issuer}`;
}

/**
 * Splits a validated asset string into `{ code, issuer }`.
 */
export function parseAsset(asset?: string): ParsedAsset {
  const normalized = normalizeAsset(asset);
  if (normalized === "XLM") {
    return { code: "XLM" };
  }
  const [code, issuer] = normalized.split(":");
  return { code, issuer };
}

/**
 * Normalizes SEP-0002 / SEP-0007 memo types (`MEMO_TEXT` / `text`, etc.).
 */
export function normalizeMemoType(memoType?: string): MemoType | undefined {
  if (memoType === undefined || memoType === null || memoType.trim() === "") {
    return undefined;
  }
  const normalized = memoType.trim().toLowerCase();
  if (normalized === "text" || normalized === "memo_text") {
    return "text";
  }
  if (normalized === "id" || normalized === "memo_id") {
    return "id";
  }
  if (normalized === "hash" || normalized === "memo_hash") {
    return "hash";
  }
  throw new Error("Memo type must be one of: text, id, hash.");
}

/**
 * Validates an optional memo and memo type pair according to Stellar rules.
 */
export function validateMemo(memo?: string, memoType?: string): { memo?: string; memoType?: MemoType } {
  const cleanMemo = typeof memo === "string" ? memo.trim() : "";
  const resolvedType = normalizeMemoType(memoType);

  if (!cleanMemo) {
    return {};
  }

  const finalType: MemoType = resolvedType ?? "text";
  if (finalType === "text") {
    if (Buffer.byteLength(cleanMemo, "utf8") > 28) {
      throw new Error("Text memo must not exceed 28 UTF-8 bytes.");
    }
  } else if (finalType === "id") {
    if (!MEMO_ID_RE.test(cleanMemo) || BigInt(cleanMemo) > MAX_UINT64) {
      throw new Error("ID memo must be a valid 64-bit unsigned integer.");
    }
  } else if (finalType === "hash") {
    if (!MEMO_HASH_RE.test(cleanMemo)) {
      throw new Error("Hash memo must be a 64-character hexadecimal string (32 bytes).");
    }
  }

  return { memo: cleanMemo, memoType: finalType };
}

/**
 * Normalizes and validates an HTTP(S) base URL while stripping trailing slashes.
 */
export function normalizeHttpUrl(
  rawUrl: string | undefined,
  fallback: string,
  label: string,
  options: { requireHttpsExceptLocalhost?: boolean } = {},
): string {
  const raw = rawUrl === undefined || rawUrl.trim() === "" ? fallback : rawUrl.trim();

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid ${label}: "${raw}" is not a valid URL.`);
  }

  const isLocalhost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "::1";

  if (options.requireHttpsExceptLocalhost) {
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocalhost)) {
      throw new Error(`Invalid ${label}: must use HTTPS (except localhost for development).`);
    }
  } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Invalid ${label}: protocol must be http or https.`);
  }

  return raw.replace(/\/+$/, "");
}
