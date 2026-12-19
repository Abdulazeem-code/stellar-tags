import { z } from 'zod';

export const DEFAULT_API_BASE_URL = 'https://stellar-tags.onrender.com';

const STELLAR_PUBKEY_REGEX = /^G[A-Z2-7]{55}$/;
const DOMAIN_REGEX = /^(?:localhost|(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,})$/;

export interface ToolTextContent {
  type: 'text';
  text: string;
}

export interface ToolResult {
  [key: string]: unknown;
  content: ToolTextContent[];
  isError?: boolean;
}

export interface FederationClientOptions {
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface ResolveTagResponse {
  stellar_address: string;
  account_id: string;
  memo_type?: string;
  memo?: string;
}

export interface LookupAddressResponse {
  username: string;
  address: string;
}

export const resolveTagInputSchema = z.object({
  tag: z
    .string()
    .trim()
    .min(1, 'tag must be a non-empty Stellar Tag (e.g. alice*stellar-tags.onrender.com)')
    .refine(isValidStellarTag, {
      message: 'tag must be a valid SEP-0002 Stellar Tag in the format <name>*<domain> with no whitespace',
    }),
});

export const lookupAddressInputSchema = z.object({
  address: z
    .string()
    .trim()
    .regex(STELLAR_PUBKEY_REGEX, 'address must be a valid Stellar public key (56-character G... StrKey)'),
});

export function isValidStellarTag(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return false;
  }
  const parts = trimmed.split('*');
  if (parts.length !== 2) {
    return false;
  }
  const [name, domain] = parts;
  return Boolean(name && domain && DOMAIN_REGEX.test(domain));
}

export function normalizeBaseUrl(apiBaseUrl?: string): string {
  const raw = apiBaseUrl == null || apiBaseUrl.trim() === ''
    ? DEFAULT_API_BASE_URL
    : apiBaseUrl.trim();

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid Stellar Tags API base URL: "${raw}".`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid Stellar Tags API base URL protocol: "${parsed.protocol}". Expected http or https.`);
  }

  return raw.replace(/\/+$/, '');
}

function extractErrorInfo(body: unknown): { code: string; message: string } {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    if (record.error && typeof record.error === 'object') {
      const errObj = record.error as Record<string, unknown>;
      return {
        code: typeof errObj.code === 'string' ? errObj.code : '',
        message: typeof errObj.message === 'string' ? errObj.message : '',
      };
    }
    if (typeof record.detail === 'string') {
      return { code: '', message: record.detail };
    }
    if (typeof record.message === 'string') {
      return { code: '', message: record.message };
    }
  }
  return { code: '', message: '' };
}

function errorResult(message: string): ToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  };
}

function jsonResult(data: unknown): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  };
}

export async function handleResolveTag(
  args: unknown,
  options: FederationClientOptions = {}
): Promise<ToolResult> {
  const parsed = resolveTagInputSchema.safeParse(args);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => i.message).join('; ');
    return errorResult(`Invalid arguments for resolve_tag: ${issues}`);
  }

  const { tag } = parsed.data;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return errorResult('Fetch API is not available in this runtime.');
  }

  let baseUrl: string;
  try {
    baseUrl = normalizeBaseUrl(options.apiBaseUrl);
  } catch (err) {
    return errorResult(err instanceof Error ? err.message : String(err));
  }

  const params = new URLSearchParams({ q: tag, type: 'name' });
  const url = `${baseUrl}/federation?${params.toString()}`;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return errorResult(`Network error while resolving Stellar Tag "${tag}": ${reason}`);
  }

  let body: unknown = null;
  let rawText = '';
  try {
    rawText = await response.text();
    if (rawText) {
      body = JSON.parse(rawText);
    }
  } catch {
    body = null;
  }

  const errInfo = extractErrorInfo(body);
  if (response.status === 404 || errInfo.code === 'NOT_FOUND') {
    const detail = errInfo.message ? ` (${errInfo.message})` : '';
    return errorResult(`Unknown Stellar Tag "${tag}": not found${detail}.`);
  }

  if (!response.ok) {
    const codeSuffix = errInfo.code ? ` ${errInfo.code}` : '';
    const detail = errInfo.message || rawText.trim() || response.statusText || 'unexpected error';
    return errorResult(`Failed to resolve Stellar Tag "${tag}" (HTTP ${response.status}${codeSuffix}): ${detail}`);
  }

  if (!body || typeof body !== 'object') {
    return errorResult(`Invalid JSON response while resolving Stellar Tag "${tag}".`);
  }

  const record = body as Record<string, unknown>;
  const accountId = typeof record.account_id === 'string' ? record.account_id.trim() : '';
  if (!accountId) {
    return errorResult(`Invalid federation response for Stellar Tag "${tag}": missing account_id.`);
  }

  const result: ResolveTagResponse = {
    stellar_address:
      typeof record.stellar_address === 'string' && record.stellar_address.trim()
        ? record.stellar_address.trim()
        : tag,
    account_id: accountId,
  };

  if (record.memo_type != null && String(record.memo_type).trim() !== '') {
    result.memo_type = String(record.memo_type);
  }
  if (record.memo != null && String(record.memo).trim() !== '') {
    result.memo = String(record.memo);
  }

  return jsonResult(result);
}

export async function handleLookupAddress(
  args: unknown,
  options: FederationClientOptions = {}
): Promise<ToolResult> {
  const parsed = lookupAddressInputSchema.safeParse(args);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => i.message).join('; ');
    return errorResult(`Invalid arguments for lookup_address: ${issues}`);
  }

  const { address } = parsed.data;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return errorResult('Fetch API is not available in this runtime.');
  }

  let baseUrl: string;
  try {
    baseUrl = normalizeBaseUrl(options.apiBaseUrl);
  } catch (err) {
    return errorResult(err instanceof Error ? err.message : String(err));
  }

  const params = new URLSearchParams({ address });
  const url = `${baseUrl}/lookup?${params.toString()}`;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return errorResult(`Network error while looking up Stellar address "${address}": ${reason}`);
  }

  let body: unknown = null;
  let rawText = '';
  try {
    rawText = await response.text();
    if (rawText) {
      body = JSON.parse(rawText);
    }
  } catch {
    body = null;
  }

  const errInfo = extractErrorInfo(body);
  if (response.status === 404 || errInfo.code === 'NOT_FOUND') {
    const detail = errInfo.message ? ` (${errInfo.message})` : '';
    return errorResult(`No Stellar Tag registered for address "${address}"${detail}.`);
  }

  if (!response.ok) {
    const codeSuffix = errInfo.code ? ` ${errInfo.code}` : '';
    const detail = errInfo.message || rawText.trim() || response.statusText || 'unexpected error';
    return errorResult(`Failed to look up Stellar address "${address}" (HTTP ${response.status}${codeSuffix}): ${detail}`);
  }

  if (!body || typeof body !== 'object') {
    return errorResult(`Invalid JSON response while looking up Stellar address "${address}".`);
  }

  const record = body as Record<string, unknown>;
  const username = typeof record.username === 'string' ? record.username.trim() : '';
  const returnedAddress =
    typeof record.address === 'string' && record.address.trim()
      ? record.address.trim()
      : address;

  if (!username) {
    return errorResult(`Invalid lookup response for Stellar address "${address}": missing username.`);
  }

  const result: LookupAddressResponse = {
    username,
    address: returnedAddress,
  };

  return jsonResult(result);
}
