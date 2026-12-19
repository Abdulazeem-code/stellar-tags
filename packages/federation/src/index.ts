/**
 * Default public Stellar Tags API base URL (testnet deployment).
 */
export const DEFAULT_BASE_URL = "https://stellar-tags.onrender.com";

/**
 * Default HTTP request timeout in milliseconds.
 */
export const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Base error class for all @stellar-tags/federation errors.
 */
export class FederationError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly details?: unknown;

  constructor(
    message: string,
    code: string,
    options?: { status?: number; details?: unknown; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "FederationError";
    this.code = code;
    this.status = options?.status;
    this.details = options?.details;
  }
}

/**
 * Raised when a tag, address, domain, or option fails local validation.
 */
export class ValidationError extends FederationError {
  constructor(message: string, code = "INVALID_INPUT") {
    super(message, code);
    this.name = "ValidationError";
  }
}

/**
 * Raised on network failures, timeouts, or aborted requests.
 */
export class NetworkError extends FederationError {
  readonly isTimeout: boolean;

  constructor(message: string, options?: { isTimeout?: boolean; cause?: unknown }) {
    super(message, options?.isTimeout ? "TIMEOUT" : "NETWORK_ERROR", {
      cause: options?.cause,
    });
    this.name = "NetworkError";
    this.isTimeout = options?.isTimeout ?? false;
  }
}

/**
 * Raised for non-2xx HTTP responses (except 404 on resolveTag / lookupAddress).
 */
export class HttpError extends FederationError {
  constructor(
    message: string,
    status: number,
    code = status >= 500 ? "SERVER_ERROR" : "CLIENT_ERROR",
    details?: unknown,
  ) {
    super(message, code, { status, details });
    this.name = "HttpError";
  }
}

export interface RequestOptions {
  /** Custom fetch implementation (defaults to globalThis.fetch). */
  fetch?: typeof globalThis.fetch;
  /** Request timeout in milliseconds (defaults to 10000). */
  timeoutMs?: number;
  /** Optional external AbortSignal to cancel the request. */
  signal?: AbortSignal;
}

export interface ResolveTagOptions extends RequestOptions {
  /**
   * Optional federation server base URL (e.g. "https://stellar-tags.onrender.com").
   * When omitted, the SDK discovers FEDERATION_SERVER from the tag domain's
   * https://<domain>/.well-known/stellar.toml file.
   */
  baseUrl?: string;
}

export interface LookupAddressOptions extends RequestOptions {
  /**
   * Optional Stellar Tags API base URL.
   * Defaults to "https://stellar-tags.onrender.com".
   */
  baseUrl?: string;
}

export interface ResolvedTag {
  accountId: string;
  stellarAddress?: string;
  memo?: string;
  memoType?: string;
}

export interface ParsedTag {
  name: string;
  domain: string;
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const ED25519_PUBLIC_KEY_VERSION_BYTE = 6 << 3; // 'G' prefix (0x30)
const STELLAR_ADDRESS_LENGTH = 56;
const DOMAIN_LABEL_REGEX =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function base32Decode(input: string): Uint8Array | null {
  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (let i = 0; i < input.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(input[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return new Uint8Array(output);
}

function crc16Xmodem(data: Uint8Array): number {
  let crc = 0x0000;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

/**
 * Validates a Stellar G... Ed25519 public key using base32 decoding, version
 * byte verification, and CRC16-XMODEM checksum — with no external SDK dependency.
 */
export function isValidStellarAddress(address: string): boolean {
  if (typeof address !== "string" || address.length !== STELLAR_ADDRESS_LENGTH) {
    return false;
  }
  if (!address.startsWith("G")) {
    return false;
  }
  const decoded = base32Decode(address);
  if (!decoded || decoded.length !== 35) {
    return false;
  }
  if (decoded[0] !== ED25519_PUBLIC_KEY_VERSION_BYTE) {
    return false;
  }
  const payload = decoded.subarray(0, 33);
  const expectedChecksum = crc16Xmodem(payload);
  const actualChecksum = decoded[33] | (decoded[34] << 8);
  return expectedChecksum === actualChecksum;
}

function validateDomain(domain: string): string {
  const trimmed = domain.trim().toLowerCase();
  if (!trimmed || (trimmed !== "localhost" && !DOMAIN_LABEL_REGEX.test(trimmed))) {
    throw new ValidationError(`Invalid domain: "${domain}"`);
  }
  return trimmed;
}

/**
 * Validates and splits a SEP-2 Stellar address tag ("name*domain").
 */
export function parseTag(tag: string): ParsedTag {
  if (typeof tag !== "string") {
    throw new ValidationError("Tag must be a string");
  }
  const trimmed = tag.trim();
  const parts = trimmed.split("*");
  if (parts.length !== 2) {
    throw new ValidationError(`Invalid Stellar tag format: "${tag}". Expected "name*domain".`);
  }
  const [rawName, rawDomain] = parts;
  const name = rawName.trim().toLowerCase();
  if (!name || /\s/.test(name)) {
    throw new ValidationError(`Invalid tag name in "${tag}"`);
  }
  const domain = validateDomain(rawDomain);
  return { name, domain };
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function normalizeHttpUrl(rawUrl: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ValidationError(`Invalid ${label}: "${rawUrl}"`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ValidationError(`Invalid ${label} protocol: "${parsed.protocol}"`);
  }
  return stripTrailingSlash(rawUrl);
}

async function fetchWithTimeout(
  url: string,
  options?: RequestOptions,
): Promise<Response> {
  const fetchFn = options?.fetch ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new NetworkError("Global fetch is not available in this environment");
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(options?.signal?.reason);
  };
  if (options?.signal) {
    if (options.signal.aborted) {
      clearTimeout(timer);
      throw new NetworkError("Request aborted", { cause: options.signal.reason });
    }
    options.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    return await fetchFn(url, {
      method: "GET",
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new NetworkError(`Request to ${url} timed out after ${timeoutMs}ms`, {
        isTimeout: true,
        cause: err,
      });
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new NetworkError(`Network request to ${url} failed: ${message}`, { cause: err });
  } finally {
    clearTimeout(timer);
    if (options?.signal) {
      options.signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

async function buildHttpError(response: Response): Promise<HttpError> {
  const fallbackCode = response.status >= 500 ? "SERVER_ERROR" : "CLIENT_ERROR";
  let bodyText = "";
  try {
    bodyText = await response.text();
  } catch {
    return new HttpError(
      `HTTP ${response.status} ${response.statusText}`.trim(),
      response.status,
      fallbackCode,
    );
  }

  if (bodyText) {
    try {
      const json = JSON.parse(bodyText) as {
        error?: { code?: string; message?: string; details?: unknown } | string;
        message?: string;
        detail?: string;
      };
      if (json.error && typeof json.error === "object") {
        return new HttpError(
          json.error.message ?? `HTTP ${response.status}`,
          response.status,
          json.error.code ?? fallbackCode,
          json.error.details,
        );
      }
      const msg =
        (typeof json.error === "string" ? json.error : undefined) ??
        json.message ??
        json.detail;
      if (msg) {
        return new HttpError(msg, response.status, fallbackCode);
      }
    } catch {
      // Non-JSON error body; fall through to status text.
    }
  }

  return new HttpError(
    `HTTP ${response.status} ${response.statusText}`.trim(),
    response.status,
    fallbackCode,
  );
}

function parseFederationServerFromToml(toml: string): string | null {
  const lines = toml.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    // Stop scanning top-level keys once a TOML table/section starts.
    if (line.startsWith("[")) {
      break;
    }
    const match = line.match(/^FEDERATION_SERVER\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    if (match) {
      const value = (match[1] ?? match[2] ?? "").trim();
      return value || null;
    }
  }
  return null;
}

/**
 * Fetches `https://<domain>/.well-known/stellar.toml` and returns its
 * `FEDERATION_SERVER` URL.
 */
export async function discoverFederationServer(
  domain: string,
  options?: RequestOptions,
): Promise<string> {
  const validDomain = validateDomain(domain);
  const tomlUrl = `https://${validDomain}/.well-known/stellar.toml`;
  const response = await fetchWithTimeout(tomlUrl, options);
  if (!response.ok) {
    throw await buildHttpError(response);
  }
  const toml = await response.text();
  const server = parseFederationServerFromToml(toml);
  if (!server) {
    throw new FederationError(
      `FEDERATION_SERVER not found in ${tomlUrl}`,
      "MISSING_FEDERATION_SERVER",
    );
  }
  return normalizeHttpUrl(server, "FEDERATION_SERVER");
}

/**
 * Resolves a SEP-2 Stellar tag (`name*domain`) to its account ID and optional memo.
 * Returns `null` when the server responds with 404.
 */
export async function resolveTag(
  tag: string,
  options?: ResolveTagOptions,
): Promise<ResolvedTag | null> {
  const { name, domain } = parseTag(tag);
  const canonicalTag = `${name}*${domain}`;

  let endpoint: string;
  if (options?.baseUrl !== undefined) {
    const base = normalizeHttpUrl(options.baseUrl, "baseUrl");
    endpoint = base.endsWith("/federation") ? base : `${base}/federation`;
  } else {
    endpoint = await discoverFederationServer(domain, options);
  }

  const url = `${endpoint}?q=${encodeURIComponent(canonicalTag)}&type=name`;
  const response = await fetchWithTimeout(url, options);

  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw await buildHttpError(response);
  }

  const data = (await response.json()) as {
    account_id?: string;
    stellar_address?: string;
    memo?: string;
    memo_type?: string;
  };

  if (!data || typeof data.account_id !== "string" || !data.account_id) {
    throw new FederationError(
      "Federation response is missing account_id",
      "INVALID_RESPONSE",
    );
  }

  const result: ResolvedTag = {
    accountId: data.account_id,
  };
  if (typeof data.stellar_address === "string") {
    result.stellarAddress = data.stellar_address;
  }
  if (typeof data.memo === "string") {
    result.memo = data.memo;
  }
  if (typeof data.memo_type === "string") {
    result.memoType = data.memo_type;
  }
  return result;
}

/**
 * Looks up the primary Stellar Tag for a `G...` Stellar address via `GET /lookup`.
 * Returns `null` when no tag is registered (404).
 */
export async function lookupAddress(
  address: string,
  options?: LookupAddressOptions,
): Promise<string | null> {
  if (!isValidStellarAddress(address)) {
    throw new ValidationError(`Invalid Stellar public key: "${address}"`, "INVALID_ADDRESS");
  }

  const base = normalizeHttpUrl(options?.baseUrl ?? DEFAULT_BASE_URL, "baseUrl");
  const url = `${base}/lookup?address=${encodeURIComponent(address)}`;
  const response = await fetchWithTimeout(url, options);

  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw await buildHttpError(response);
  }

  const data = (await response.json()) as { username?: string; address?: string };
  if (!data || typeof data.username !== "string" || !data.username) {
    throw new FederationError("Lookup response is missing username", "INVALID_RESPONSE");
  }
  return data.username;
}
