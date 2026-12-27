import type {
	IDataObject,
	IHttpRequestOptions,
	IN8nHttpFullResponse,
	INode,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

export const DEFAULT_BASE_URL = 'https://stellar-tags.onrender.com';
export const DEFAULT_TIMEOUT_MS = 10_000;

export type HttpRequestExecutor = (options: IHttpRequestOptions) => Promise<IN8nHttpFullResponse>;

export interface StellarTagsRequestOptions {
	baseUrl?: string;
	discoverFederationServer?: boolean;
	ignoreNotFound?: boolean;
	timeoutMs?: number;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ED25519_PUBLIC_KEY_VERSION_BYTE = 6 << 3;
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

export function isValidStellarAddress(address: string): boolean {
	if (typeof address !== 'string' || address.length !== STELLAR_ADDRESS_LENGTH) {
		return false;
	}
	if (!address.startsWith('G')) {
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

function validateDomain(domain: string, node: INode, itemIndex: number): string {
	const trimmed = domain.trim().toLowerCase();
	if (!trimmed || (trimmed !== 'localhost' && !DOMAIN_LABEL_REGEX.test(trimmed))) {
		throw new NodeOperationError(node, `Invalid Stellar tag domain: "${domain}"`, { itemIndex });
	}
	return trimmed;
}

export function parseTag(
	tag: string,
	node: INode,
	itemIndex: number,
): { name: string; domain: string; canonicalTag: string } {
	if (typeof tag !== 'string' || !tag.trim()) {
		throw new NodeOperationError(node, 'Tag must be a non-empty string in "name*domain" format', {
			itemIndex,
		});
	}
	const trimmed = tag.trim();
	const parts = trimmed.split('*');
	if (parts.length !== 2) {
		throw new NodeOperationError(
			node,
			`Invalid Stellar tag format: "${tag}". Expected "name*domain".`,
			{ itemIndex },
		);
	}
	const [rawName, rawDomain] = parts;
	const name = rawName.trim().toLowerCase();
	if (!name || /\s/.test(name)) {
		throw new NodeOperationError(node, `Invalid tag name in "${tag}"`, { itemIndex });
	}
	const domain = validateDomain(rawDomain, node, itemIndex);
	return { name, domain, canonicalTag: `${name}*${domain}` };
}

export function normalizeHttpUrl(
	rawUrl: string,
	label: string,
	node: INode,
	itemIndex: number,
): string {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch {
		throw new NodeOperationError(node, `Invalid ${label}: "${rawUrl}"`, { itemIndex });
	}
	if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
		throw new NodeOperationError(node, `Invalid ${label} protocol: "${parsed.protocol}"`, {
			itemIndex,
		});
	}
	return rawUrl.trim().replace(/\/+$/, '');
}

export function parseFederationServerFromToml(toml: string): string | null {
	const lines = toml.split(/\r?\n/);
	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line || line.startsWith('#')) {
			continue;
		}
		if (line.startsWith('[')) {
			break;
		}
		const match = line.match(/^FEDERATION_SERVER\s*=\s*(?:"([^"]*)"|'([^']*)')/);
		if (match) {
			const value = (match[1] ?? match[2] ?? '').trim();
			return value || null;
		}
	}
	return null;
}

function parseBodyAsObject(body: unknown): JsonObject | null {
	if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
		return body as JsonObject;
	}
	if (typeof body === 'string' && body.trim()) {
		try {
			const parsed: unknown = JSON.parse(body);
			if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
				return parsed as JsonObject;
			}
		} catch {
			return null;
		}
	}
	return null;
}

function buildApiError(
	node: INode,
	itemIndex: number,
	response: IN8nHttpFullResponse,
	fallbackMessage: string,
): NodeApiError {
	const statusCode = response.statusCode;
	const parsed = parseBodyAsObject(response.body);
	let message = fallbackMessage;
	let description: string | undefined;

	if (parsed) {
		const errField = parsed.error;
		if (typeof errField === 'object' && errField !== null && !Array.isArray(errField)) {
			const errObj = errField as JsonObject;
			if (typeof errObj.message === 'string' && errObj.message) {
				message = errObj.message;
			}
			if (typeof errObj.code === 'string' && errObj.code) {
				description = `API error code: ${errObj.code}`;
			}
		} else if (typeof errField === 'string' && errField) {
			message = errField;
		} else if (typeof parsed.message === 'string' && parsed.message) {
			message = parsed.message;
		}
	}

	const errorPayload: JsonObject = parsed ?? {
		statusCode,
		message,
	};

	return new NodeApiError(node, errorPayload, {
		message,
		description,
		httpCode: String(statusCode),
		itemIndex,
	});
}

async function performRequest(
	httpRequest: HttpRequestExecutor,
	node: INode,
	itemIndex: number,
	options: IHttpRequestOptions,
): Promise<IN8nHttpFullResponse> {
	try {
		return await httpRequest({
			...options,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		});
	} catch (error) {
		throw new NodeApiError(node, error as JsonObject, { itemIndex });
	}
}

function resolveTimeoutMs(node: INode, itemIndex: number, timeoutMs?: number): number {
	const effective = timeoutMs ?? DEFAULT_TIMEOUT_MS;
	if (!Number.isFinite(effective) || effective <= 0) {
		throw new NodeOperationError(node, 'Timeout must be a positive number of milliseconds', {
			itemIndex,
		});
	}
	return effective;
}

export async function discoverFederationServer(
	httpRequest: HttpRequestExecutor,
	node: INode,
	itemIndex: number,
	domain: string,
	timeoutMs?: number,
): Promise<string> {
	const validDomain = validateDomain(domain, node, itemIndex);
	const tomlUrl = `https://${validDomain}/.well-known/stellar.toml`;
	const response = await performRequest(httpRequest, node, itemIndex, {
		method: 'GET',
		url: tomlUrl,
		json: false,
		timeout: resolveTimeoutMs(node, itemIndex, timeoutMs),
	});

	if (response.statusCode < 200 || response.statusCode >= 300) {
		throw buildApiError(
			node,
			itemIndex,
			response,
			`Failed to fetch stellar.toml from ${tomlUrl} (HTTP ${response.statusCode})`,
		);
	}

	const toml = typeof response.body === 'string' ? response.body : String(response.body ?? '');
	const server = parseFederationServerFromToml(toml);
	if (!server) {
		throw new NodeOperationError(node, `FEDERATION_SERVER not found in ${tomlUrl}`, {
			itemIndex,
		});
	}

	return normalizeHttpUrl(server, 'FEDERATION_SERVER', node, itemIndex);
}

export async function resolveTagOperation(
	httpRequest: HttpRequestExecutor,
	node: INode,
	itemIndex: number,
	tag: string,
	options: StellarTagsRequestOptions = {},
): Promise<IDataObject> {
	const { domain, canonicalTag } = parseTag(tag, node, itemIndex);
	const timeout = resolveTimeoutMs(node, itemIndex, options.timeoutMs);

	let endpoint: string;
	if (options.discoverFederationServer) {
		endpoint = await discoverFederationServer(httpRequest, node, itemIndex, domain, timeout);
	} else {
		const base = normalizeHttpUrl(
			options.baseUrl && options.baseUrl.trim() ? options.baseUrl : DEFAULT_BASE_URL,
			'Base URL',
			node,
			itemIndex,
		);
		endpoint = base.endsWith('/federation') ? base : `${base}/federation`;
	}

	const response = await performRequest(httpRequest, node, itemIndex, {
		method: 'GET',
		url: endpoint,
		qs: {
			q: canonicalTag,
			type: 'name',
		},
		json: true,
		timeout,
	});

	if (response.statusCode === 404) {
		if (options.ignoreNotFound) {
			return {
				found: false,
				stellar_address: canonicalTag,
			};
		}
		throw buildApiError(node, itemIndex, response, `Tag "${canonicalTag}" not found`);
	}

	if (response.statusCode < 200 || response.statusCode >= 300) {
		throw buildApiError(
			node,
			itemIndex,
			response,
			`Federation request failed with HTTP ${response.statusCode}`,
		);
	}

	const data = parseBodyAsObject(response.body);
	if (!data || typeof data.account_id !== 'string' || !data.account_id) {
		throw new NodeApiError(node, (data ?? {}) as JsonObject, {
			message: 'Federation response is missing account_id',
			httpCode: String(response.statusCode),
			itemIndex,
		});
	}

	return {
		found: true,
		...data,
	};
}

export async function lookupAddressOperation(
	httpRequest: HttpRequestExecutor,
	node: INode,
	itemIndex: number,
	address: string,
	options: StellarTagsRequestOptions = {},
): Promise<IDataObject> {
	const trimmedAddress = typeof address === 'string' ? address.trim() : '';
	if (!isValidStellarAddress(trimmedAddress)) {
		throw new NodeOperationError(node, `Invalid Stellar public key: "${address}"`, {
			itemIndex,
		});
	}

	const base = normalizeHttpUrl(
		options.baseUrl && options.baseUrl.trim() ? options.baseUrl : DEFAULT_BASE_URL,
		'Base URL',
		node,
		itemIndex,
	);
	const timeout = resolveTimeoutMs(node, itemIndex, options.timeoutMs);

	const response = await performRequest(httpRequest, node, itemIndex, {
		method: 'GET',
		url: `${base}/lookup`,
		qs: {
			address: trimmedAddress,
		},
		json: true,
		timeout,
	});

	if (response.statusCode === 404) {
		if (options.ignoreNotFound) {
			return {
				found: false,
				address: trimmedAddress,
			};
		}
		throw buildApiError(
			node,
			itemIndex,
			response,
			`No Stellar tag found for address "${trimmedAddress}"`,
		);
	}

	if (response.statusCode < 200 || response.statusCode >= 300) {
		throw buildApiError(
			node,
			itemIndex,
			response,
			`Address lookup failed with HTTP ${response.statusCode}`,
		);
	}

	const data = parseBodyAsObject(response.body);
	if (!data || typeof data.username !== 'string' || !data.username) {
		throw new NodeApiError(node, (data ?? {}) as JsonObject, {
			message: 'Lookup response is missing username',
			httpCode: String(response.statusCode),
			itemIndex,
		});
	}

	return {
		found: true,
		...data,
	};
}

export async function getPaymentRequestOperation(
	httpRequest: HttpRequestExecutor,
	node: INode,
	itemIndex: number,
	paymentRequestId: string,
	options: StellarTagsRequestOptions = {},
): Promise<IDataObject> {
	const trimmedId = typeof paymentRequestId === 'string' ? paymentRequestId.trim() : '';
	if (!trimmedId || trimmedId.includes('/') || trimmedId.includes('..')) {
		throw new NodeOperationError(
			node,
			'Payment Request ID must be a non-empty identifier without path separators',
			{ itemIndex },
		);
	}

	const base = normalizeHttpUrl(
		options.baseUrl && options.baseUrl.trim() ? options.baseUrl : DEFAULT_BASE_URL,
		'Base URL',
		node,
		itemIndex,
	);
	const timeout = resolveTimeoutMs(node, itemIndex, options.timeoutMs);

	const response = await performRequest(httpRequest, node, itemIndex, {
		method: 'GET',
		url: `${base}/payment-requests/${encodeURIComponent(trimmedId)}`,
		json: true,
		timeout,
	});

	if (response.statusCode === 404) {
		if (options.ignoreNotFound) {
			return {
				found: false,
				id: trimmedId,
			};
		}
		throw buildApiError(
			node,
			itemIndex,
			response,
			`Payment request "${trimmedId}" not found`,
		);
	}

	if (response.statusCode < 200 || response.statusCode >= 300) {
		throw buildApiError(
			node,
			itemIndex,
			response,
			`Payment request lookup failed with HTTP ${response.statusCode}`,
		);
	}

	const body = parseBodyAsObject(response.body);
	const data = body ? parseBodyAsObject(body.data) : null;
	if (!data || typeof data.id !== 'string' || typeof data.status !== 'string') {
		throw new NodeApiError(node, (body ?? {}) as JsonObject, {
			message: 'Payment request response is missing data payload',
			httpCode: String(response.statusCode),
			itemIndex,
		});
	}

	return {
		found: true,
		...data,
	};
}
