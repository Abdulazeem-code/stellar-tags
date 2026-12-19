/**
 * Default public Stellar Tags API base URL (testnet deployment).
 */
export const DEFAULT_BASE_URL = "https://stellar-tags.onrender.com";

/**
 * Default HTTP request timeout in milliseconds.
 */
export const DEFAULT_TIMEOUT_MS = 10_000;

export type PaymentRequestStatus = "pending" | "paid" | "expired" | "cancelled";

export type MemoType = "text" | "id" | "hash";

export interface PaymentRequest {
  id: string;
  tag: string;
  destination: string;
  amount: string;
  asset: string;
  memoType: MemoType | string;
  memo: string;
  description: string | null;
  status: PaymentRequestStatus;
  expiresAt: string;
  paidAt: string | null;
  transactionHash: string | null;
  createdAt?: string;
}

export interface CreatePaymentRequestInput {
  /** Tag to be paid (e.g. "alice*stellartags.xyz"). */
  tag: string;
  /** Positive decimal string with at most 7 decimal places (never a float). */
  amount: string;
  /** Asset code ("XLM" by default) or "CODE:ISSUER". */
  asset?: string;
  /** Optional unique memo (max 28 characters). */
  memo?: string;
  /** Optional memo type ("text", "id", or "hash"). */
  memoType?: MemoType;
  /** Optional description shown to the payer (max 140 characters). */
  description?: string;
  /** Optional ISO 8601 expiration timestamp. */
  expiresAt?: string;
}

export interface CreatePaymentRequestResult {
  data: PaymentRequest;
  link: string;
  sep7: string;
}

export interface SignerResult {
  signature: string;
  address: string;
}

/**
 * Callback that signs a message (SEP-53) and returns the base64 signature and
 * signing Stellar account address. No secret key ever passes through this package.
 */
export type MessageSigner = (message: string) => Promise<SignerResult>;

export interface RequestOptions {
  /** Base URL of the Stellar Tags API. Defaults to https://stellar-tags.onrender.com. */
  baseUrl?: string;
  /** Custom fetch implementation (defaults to globalThis.fetch). */
  fetch?: typeof globalThis.fetch;
  /** Request timeout in milliseconds (defaults to 10000). */
  timeoutMs?: number;
  /** Optional external AbortSignal to cancel the request. */
  signal?: AbortSignal;
}

export interface CreatePaymentRequestOptions extends RequestOptions {
  signer: MessageSigner;
  /** Optional explicit Idempotency-Key header (random UUID generated when omitted). */
  idempotencyKey?: string;
}

export interface CancelPaymentRequestOptions extends RequestOptions {
  signer: MessageSigner;
  /**
   * Optional tag for the payment request. When provided, avoids an extra GET
   * request to look up the tag before constructing the message to sign.
   */
  tag?: string;
}

/**
 * Typed error raised for Stellar Tags API responses, validation failures, and
 * network/timeout errors.
 */
export class StellarTagsError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly details?: unknown;
  readonly correlationId?: string;
  readonly referenceId?: string;

  constructor(
    message: string,
    code: string,
    options?: {
      status?: number;
      details?: unknown;
      correlationId?: string;
      referenceId?: string;
      cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "StellarTagsError";
    this.code = code;
    this.status = options?.status;
    this.details = options?.details;
    this.correlationId = options?.correlationId;
    this.referenceId = options?.referenceId;
  }
}

const AMOUNT_REGEX = /^\d+(?:\.\d{1,7})?$/;

/**
 * Builds the canonical SEP-53 message signed for creating or cancelling a
 * payment request: `payment-request:<lower-case tag>`.
 */
export function buildPaymentRequestMessage(tag: string): string {
  if (typeof tag !== "string" || !tag.trim()) {
    throw new StellarTagsError("Tag must be a non-empty string", "INVALID_INPUT");
  }
  return `payment-request:${tag.trim().toLowerCase()}`;
}

/**
 * Validates that `amount` is a positive decimal string with at most 7 decimal
 * places. Numeric floats are intentionally rejected.
 */
export function validateAmount(amount: string): string {
  if (typeof amount !== "string") {
    throw new StellarTagsError(
      "Amount must be a decimal string with at most 7 decimal places (never a number)",
      "INVALID_INPUT",
    );
  }
  const trimmed = amount.trim();
  if (!AMOUNT_REGEX.test(trimmed)) {
    throw new StellarTagsError(
      `Invalid amount "${amount}": expected a positive decimal string with at most 7 decimal places`,
      "INVALID_INPUT",
    );
  }
  // Ensure the value is strictly greater than zero without floating-point parsing.
  if (!/[1-9]/.test(trimmed)) {
    throw new StellarTagsError(
      `Invalid amount "${amount}": amount must be greater than zero`,
      "INVALID_INPUT",
    );
  }
  return trimmed;
}

function normalizeBaseUrl(baseUrl?: string): string {
  const raw = baseUrl ?? DEFAULT_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new StellarTagsError(`Invalid baseUrl: "${raw}"`, "INVALID_INPUT");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new StellarTagsError(
      `Invalid baseUrl protocol: "${parsed.protocol}"`,
      "INVALID_INPUT",
    );
  }
  return raw.replace(/\/+$/, "");
}

function generateIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  throw new StellarTagsError(
    "crypto.randomUUID is not available; pass an explicit idempotencyKey option",
    "INVALID_INPUT",
  );
}

async function signMessage(signer: MessageSigner, tag: string): Promise<SignerResult> {
  if (typeof signer !== "function") {
    throw new StellarTagsError("signer must be a function", "INVALID_INPUT");
  }
  const message = buildPaymentRequestMessage(tag);
  const result = await signer(message);
  if (
    !result ||
    typeof result.signature !== "string" ||
    !result.signature.trim() ||
    typeof result.address !== "string" ||
    !result.address.trim()
  ) {
    throw new StellarTagsError(
      "signer must return { signature, address } with non-empty strings",
      "INVALID_INPUT",
    );
  }
  return {
    signature: result.signature.trim(),
    address: result.address.trim(),
  };
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  options?: RequestOptions,
): Promise<T> {
  const fetchFn = options?.fetch ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new StellarTagsError(
      "Global fetch is not available in this environment",
      "NETWORK_ERROR",
    );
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
      throw new StellarTagsError("Request aborted", "NETWORK_ERROR", {
        cause: options.signal.reason,
      });
    }
    options.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetchFn(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new StellarTagsError(
        `Request to ${url} timed out after ${timeoutMs}ms`,
        "TIMEOUT",
        { cause: err },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new StellarTagsError(`Network request failed: ${message}`, "NETWORK_ERROR", {
      cause: err,
    });
  } finally {
    clearTimeout(timer);
    if (options?.signal) {
      options.signal.removeEventListener("abort", onExternalAbort);
    }
  }

  const text = await response.text();
  let parsed: unknown = undefined;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
  }

  if (!response.ok) {
    const fallbackCode = response.status >= 500 ? "INTERNAL_ERROR" : "CLIENT_ERROR";
    if (parsed && typeof parsed === "object") {
      const body = parsed as {
        error?: { code?: string; message?: string; details?: unknown };
        correlation_id?: string;
        reference_id?: string;
        message?: string;
      };
      if (body.error && typeof body.error === "object") {
        throw new StellarTagsError(
          body.error.message ?? `HTTP ${response.status}`,
          body.error.code ?? fallbackCode,
          {
            status: response.status,
            details: body.error.details,
            correlationId: body.correlation_id,
            referenceId: body.reference_id,
          },
        );
      }
      if (typeof body.message === "string" && body.message) {
        throw new StellarTagsError(body.message, fallbackCode, {
          status: response.status,
        });
      }
    }
    throw new StellarTagsError(
      `HTTP ${response.status} ${response.statusText}`.trim(),
      fallbackCode,
      { status: response.status },
    );
  }

  if (!parsed || typeof parsed !== "object") {
    throw new StellarTagsError("API returned invalid JSON response", "INVALID_RESPONSE", {
      status: response.status,
    });
  }

  return parsed as T;
}

/**
 * Creates a new pending payment request signed via the supplied `signer` callback.
 */
export async function createPaymentRequest(
  input: CreatePaymentRequestInput,
  options: CreatePaymentRequestOptions,
): Promise<CreatePaymentRequestResult> {
  if (!input || typeof input !== "object") {
    throw new StellarTagsError("Input must be an object", "INVALID_INPUT");
  }
  const tag = typeof input.tag === "string" ? input.tag.trim().toLowerCase() : "";
  if (!tag) {
    throw new StellarTagsError("tag must be a non-empty string", "INVALID_INPUT");
  }
  const amount = validateAmount(input.amount);
  const asset = input.asset ?? "XLM";
  const baseUrl = normalizeBaseUrl(options?.baseUrl);
  const { signature, address } = await signMessage(options?.signer, tag);
  const idempotencyKey = options?.idempotencyKey ?? generateIdempotencyKey();

  const body: Record<string, string> = {
    tag,
    amount,
    asset,
  };
  if (input.memo !== undefined) body.memo = input.memo;
  if (input.memoType !== undefined) body.memoType = input.memoType;
  if (input.description !== undefined) body.description = input.description;
  if (input.expiresAt !== undefined) body.expiresAt = input.expiresAt;

  const response = await requestJson<{
    ok: boolean;
    data: PaymentRequest;
    link: string;
    sep7: string;
  }>(
    `${baseUrl}/payment-requests`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
        "X-Stellar-Signature": signature,
        "X-Stellar-Signer": address,
      },
      body: JSON.stringify(body),
    },
    options,
  );

  return {
    data: response.data,
    link: response.link,
    sep7: response.sep7,
  };
}

/**
 * Fetches a single payment request by ID.
 */
export async function getPaymentRequest(
  id: string,
  options?: RequestOptions,
): Promise<PaymentRequest> {
  if (typeof id !== "string" || !id.trim()) {
    throw new StellarTagsError("id must be a non-empty string", "INVALID_INPUT");
  }
  const baseUrl = normalizeBaseUrl(options?.baseUrl);
  const response = await requestJson<{ ok: boolean; data: PaymentRequest }>(
    `${baseUrl}/payment-requests/${encodeURIComponent(id.trim())}`,
    {
      method: "GET",
    },
    options,
  );
  return response.data;
}

/**
 * Cancels a pending payment request signed via the supplied `signer` callback.
 * If `options.tag` is omitted, fetches the request first to determine the tag to sign.
 */
export async function cancelPaymentRequest(
  id: string,
  options: CancelPaymentRequestOptions,
): Promise<PaymentRequest> {
  if (typeof id !== "string" || !id.trim()) {
    throw new StellarTagsError("id must be a non-empty string", "INVALID_INPUT");
  }
  const trimmedId = id.trim();
  const baseUrl = normalizeBaseUrl(options?.baseUrl);
  const tag =
    typeof options?.tag === "string" && options.tag.trim()
      ? options.tag.trim().toLowerCase()
      : (await getPaymentRequest(trimmedId, options)).tag;

  const { signature, address } = await signMessage(options?.signer, tag);

  const response = await requestJson<{ ok: boolean; data: PaymentRequest }>(
    `${baseUrl}/payment-requests/${encodeURIComponent(trimmedId)}/cancel`,
    {
      method: "POST",
      headers: {
        "X-Stellar-Signature": signature,
        "X-Stellar-Signer": address,
      },
    },
    options,
  );
  return response.data;
}
