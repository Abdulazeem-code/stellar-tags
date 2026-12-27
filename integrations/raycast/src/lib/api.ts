import {
  isValidStellarPublicKey,
  MemoType,
  normalizeHttpUrl,
  normalizeMemoType,
  normalizeStellarTag,
} from "./validation";

export const DEFAULT_API_BASE_URL = "https://stellar-tags.onrender.com";
export const DEFAULT_TIMEOUT_MS = 15_000;

export type FetchFn = typeof globalThis.fetch;

export interface ApiClientOptions {
  apiBaseUrl?: string;
  defaultDomain?: string;
  fetchImpl?: FetchFn;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface FederationTagResult {
  tag: string;
  stellarAddress: string;
  accountId: string;
  memo?: string;
  memoType?: MemoType;
}

export interface AddressLookupResult {
  username: string;
  address: string;
}

export interface StellarTomlInfo {
  tomlUrl: string;
  federationServer: string;
  networkPassphrase?: string;
  horizonUrl?: string;
}

export interface UnifiedLookupResult {
  query: string;
  kind: "tag" | "address";
  tag?: string;
  stellarAddress: string;
  accountId: string;
  memo?: string;
  memoType?: MemoType;
}

export class StellarTagsApiError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly details?: unknown;
  readonly correlationId?: string;

  constructor(
    message: string,
    code: string,
    options?: {
      status?: number;
      details?: unknown;
      correlationId?: string;
      cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "StellarTagsApiError";
    this.code = code;
    this.status = options?.status;
    this.details = options?.details;
    this.correlationId = options?.correlationId;
  }
}

function extractApiError(
  body: unknown,
  rawText: string,
  status: number,
  statusText: string,
): { code: string; message: string; details?: unknown; correlationId?: string } {
  const fallbackCode = status === 404 ? "NOT_FOUND" : status >= 500 ? "INTERNAL_ERROR" : "CLIENT_ERROR";

  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const correlationId = typeof record.correlation_id === "string" ? record.correlation_id : undefined;

    if (record.error && typeof record.error === "object") {
      const errObj = record.error as Record<string, unknown>;
      return {
        code: typeof errObj.code === "string" && errObj.code ? errObj.code : fallbackCode,
        message:
          typeof errObj.message === "string" && errObj.message ? errObj.message : `HTTP ${status} ${statusText}`.trim(),
        details: errObj.details,
        correlationId,
      };
    }

    if (typeof record.error === "string" && record.error) {
      return { code: fallbackCode, message: record.error, correlationId };
    }
    if (typeof record.detail === "string" && record.detail) {
      return { code: fallbackCode, message: record.detail, correlationId };
    }
    if (typeof record.message === "string" && record.message) {
      return { code: fallbackCode, message: record.message, correlationId };
    }
  }

  return {
    code: fallbackCode,
    message: rawText.trim() || `HTTP ${status} ${statusText}`.trim(),
  };
}

async function performRequest(
  url: string,
  accept: string,
  options: ApiClientOptions = {},
): Promise<{ status: number; statusText: string; ok: boolean; text: string }> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new StellarTagsApiError("Fetch API is not available in this runtime.", "NETWORK_ERROR");
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(options.signal?.reason);
  };

  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timer);
      throw new StellarTagsApiError("Request was cancelled.", "ABORTED", {
        cause: options.signal.reason,
      });
    }
    options.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetchFn(url, {
      method: "GET",
      headers: { Accept: accept },
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new StellarTagsApiError(`Request to ${url} timed out after ${timeoutMs}ms.`, "TIMEOUT", {
        cause: err,
      });
    }
    if (options.signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
      throw new StellarTagsApiError("Request was cancelled.", "ABORTED", { cause: err });
    }
    const reason = err instanceof Error ? err.message : String(err);
    throw new StellarTagsApiError(`Network error: ${reason}`, "NETWORK_ERROR", { cause: err });
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener("abort", onExternalAbort);
    }
  }

  const text = await response.text();
  return {
    status: response.status,
    statusText: response.statusText,
    ok: response.ok,
    text,
  };
}

async function fetchJson<T>(url: string, options: ApiClientOptions = {}): Promise<T> {
  const result = await performRequest(url, "application/json", options);

  let parsed: unknown = null;
  if (result.text) {
    try {
      parsed = JSON.parse(result.text);
    } catch {
      parsed = null;
    }
  }

  if (!result.ok) {
    const errInfo = extractApiError(parsed, result.text, result.status, result.statusText);
    throw new StellarTagsApiError(errInfo.message, errInfo.code, {
      status: result.status,
      details: errInfo.details,
      correlationId: errInfo.correlationId,
    });
  }

  if (!parsed || typeof parsed !== "object") {
    throw new StellarTagsApiError("API returned an invalid JSON response.", "INVALID_RESPONSE", {
      status: result.status,
    });
  }

  return parsed as T;
}

function parseMemoFields(record: Record<string, unknown>): { memo?: string; memoType?: MemoType } {
  const rawMemo = record.memo != null ? String(record.memo).trim() : "";
  if (!rawMemo) {
    return {};
  }
  let memoType: MemoType | undefined;
  if (record.memo_type != null && String(record.memo_type).trim() !== "") {
    try {
      memoType = normalizeMemoType(String(record.memo_type));
    } catch {
      memoType = undefined;
    }
  }
  return { memo: rawMemo, memoType };
}

/**
 * Resolves a Stellar Tag (`name` or `name*domain`) via SEP-0002 federation:
 * `GET /federation?q=<tag>&type=name`
 */
export async function resolveTag(rawTag: string, options: ApiClientOptions = {}): Promise<FederationTagResult> {
  const tag = normalizeStellarTag(rawTag, options.defaultDomain);
  const baseUrl = normalizeHttpUrl(options.apiBaseUrl, DEFAULT_API_BASE_URL, "API Base URL");
  const params = new URLSearchParams({ q: tag, type: "name" });
  const url = `${baseUrl}/federation?${params.toString()}`;

  const record = await fetchJson<Record<string, unknown>>(url, options);
  const accountId = typeof record.account_id === "string" ? record.account_id.trim() : "";
  if (!accountId || !isValidStellarPublicKey(accountId)) {
    throw new StellarTagsApiError(
      `Invalid federation response for "${tag}": missing or invalid account_id.`,
      "INVALID_RESPONSE",
    );
  }

  const stellarAddress =
    typeof record.stellar_address === "string" && record.stellar_address.trim() ? record.stellar_address.trim() : tag;

  const { memo, memoType } = parseMemoFields(record);

  return {
    tag,
    stellarAddress,
    accountId,
    memo,
    memoType,
  };
}

/**
 * Reverse-resolves a Stellar `G...` address via SEP-0002 federation:
 * `GET /federation?q=<G...>&type=id`
 */
export async function reverseResolveAddress(
  rawAddress: string,
  options: ApiClientOptions = {},
): Promise<FederationTagResult> {
  const address = typeof rawAddress === "string" ? rawAddress.trim().toUpperCase() : "";
  if (!isValidStellarPublicKey(address)) {
    throw new StellarTagsApiError("Address must be a valid Stellar public key (G...).", "INVALID_INPUT");
  }

  const baseUrl = normalizeHttpUrl(options.apiBaseUrl, DEFAULT_API_BASE_URL, "API Base URL");
  const params = new URLSearchParams({ q: address, type: "id" });
  const url = `${baseUrl}/federation?${params.toString()}`;

  const record = await fetchJson<Record<string, unknown>>(url, options);
  const accountId =
    typeof record.account_id === "string" && record.account_id.trim() ? record.account_id.trim() : address;
  const stellarAddress = typeof record.stellar_address === "string" ? record.stellar_address.trim() : "";

  if (!stellarAddress) {
    throw new StellarTagsApiError(
      `Invalid reverse federation response for "${address}": missing stellar_address.`,
      "INVALID_RESPONSE",
    );
  }

  const { memo, memoType } = parseMemoFields(record);

  return {
    tag: stellarAddress,
    stellarAddress,
    accountId,
    memo,
    memoType,
  };
}

/**
 * Looks up the primary Stellar Tag registered for a `G...` address:
 * `GET /lookup?address=<G...>`
 */
export async function lookupAddress(rawAddress: string, options: ApiClientOptions = {}): Promise<AddressLookupResult> {
  const address = typeof rawAddress === "string" ? rawAddress.trim().toUpperCase() : "";
  if (!isValidStellarPublicKey(address)) {
    throw new StellarTagsApiError("Address must be a valid Stellar public key (G...).", "INVALID_INPUT");
  }

  const baseUrl = normalizeHttpUrl(options.apiBaseUrl, DEFAULT_API_BASE_URL, "API Base URL");
  const params = new URLSearchParams({ address });
  const url = `${baseUrl}/lookup?${params.toString()}`;

  const record = await fetchJson<Record<string, unknown>>(url, options);
  const username = typeof record.username === "string" ? record.username.trim() : "";
  const returnedAddress = typeof record.address === "string" && record.address.trim() ? record.address.trim() : address;

  if (!username) {
    throw new StellarTagsApiError(`Invalid lookup response for "${address}": missing username.`, "INVALID_RESPONSE");
  }

  return {
    username,
    address: returnedAddress,
  };
}

function parseTomlStringValue(toml: string, key: string): string | undefined {
  const regex = new RegExp(`^\\s*${key}\\s*=\\s*(?:"([^"\\r\\n]*)"|'([^'\\r\\n]*)')`, "m");
  const match = regex.exec(toml);
  const value = match?.[1] ?? match?.[2];
  return value ? value.trim() : undefined;
}

/**
 * Fetches `/.well-known/stellar.toml` from the API origin and parses `FEDERATION_SERVER`.
 */
export async function fetchStellarToml(options: ApiClientOptions = {}): Promise<StellarTomlInfo> {
  const baseUrl = normalizeHttpUrl(options.apiBaseUrl, DEFAULT_API_BASE_URL, "API Base URL");
  const tomlUrl = new URL("/.well-known/stellar.toml", `${baseUrl}/`).toString();

  const result = await performRequest(tomlUrl, "text/plain, application/toml, */*", options);
  if (!result.ok) {
    throw new StellarTagsApiError(
      `Failed to fetch stellar.toml (HTTP ${result.status}).`,
      result.status === 404 ? "NOT_FOUND" : "UPSTREAM_ERROR",
      { status: result.status },
    );
  }

  const federationServer = parseTomlStringValue(result.text, "FEDERATION_SERVER");
  if (!federationServer) {
    throw new StellarTagsApiError("stellar.toml did not publish a FEDERATION_SERVER entry.", "INVALID_RESPONSE");
  }

  return {
    tomlUrl,
    federationServer,
    networkPassphrase: parseTomlStringValue(result.text, "NETWORK_PASSPHRASE"),
    horizonUrl: parseTomlStringValue(result.text, "HORIZON_URL"),
  };
}

/**
 * Resolves either a Stellar Tag (`name` / `name*domain`) or a `G...` public key.
 * For `G...` public keys, combines `/lookup` (primary tag) and `/federation?type=id`
 * (memo metadata) so developers get complete details in one step.
 */
export async function resolveInput(rawQuery: string, options: ApiClientOptions = {}): Promise<UnifiedLookupResult> {
  const trimmed = typeof rawQuery === "string" ? rawQuery.trim() : "";
  if (!trimmed) {
    throw new StellarTagsApiError("Enter a Stellar Tag or Stellar public key.", "INVALID_INPUT");
  }

  const upper = trimmed.toUpperCase();
  if (/^G[A-Z0-9]{55}$/.test(upper)) {
    if (!isValidStellarPublicKey(upper)) {
      throw new StellarTagsApiError("Invalid Stellar public key checksum.", "INVALID_INPUT");
    }

    const [lookupResult, federationResult] = await Promise.allSettled([
      lookupAddress(upper, options),
      reverseResolveAddress(upper, options),
    ]);

    const lookupOk = lookupResult.status === "fulfilled" ? lookupResult.value : null;
    const fedOk = federationResult.status === "fulfilled" ? federationResult.value : null;

    if (lookupOk || fedOk) {
      const resolvedTag = lookupOk?.username || fedOk?.stellarAddress;
      return {
        query: upper,
        kind: "address",
        tag: resolvedTag,
        stellarAddress: resolvedTag || upper,
        accountId: lookupOk?.address || fedOk?.accountId || upper,
        memo: fedOk?.memo,
        memoType: fedOk?.memoType,
      };
    }

    const errors: unknown[] = [];
    if (lookupResult.status === "rejected") {
      errors.push(lookupResult.reason);
    }
    if (federationResult.status === "rejected") {
      errors.push(federationResult.reason);
    }
    const nonNotFound = errors.find((err) => !(err instanceof StellarTagsApiError && err.code === "NOT_FOUND"));
    throw nonNotFound ?? errors[0];
  }

  const resolved = await resolveTag(trimmed, options);
  return {
    query: resolved.tag,
    kind: "tag",
    tag: resolved.tag,
    stellarAddress: resolved.stellarAddress,
    accountId: resolved.accountId,
    memo: resolved.memo,
    memoType: resolved.memoType,
  };
}
