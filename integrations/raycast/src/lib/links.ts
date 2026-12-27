import {
  extractLocalTag,
  isValidStellarPublicKey,
  MemoType,
  normalizeAsset,
  normalizeHttpUrl,
  parseAsset,
  validateAmount,
  validateMemo,
} from "./validation";

export const DEFAULT_PAY_PAGE_BASE_URL = "https://stellar-tags.vercel.app";

const SEP7_MEMO_TYPES: Record<MemoType, string> = {
  text: "MEMO_TEXT",
  id: "MEMO_ID",
  hash: "MEMO_HASH",
};

export interface BuildPaymentLinkInput {
  baseUrl?: string;
  tag: string;
  amount: string;
  asset?: string;
  memo?: string;
  memoType?: string;
  requestId?: string;
}

export interface BuildSep7UriInput {
  destination: string;
  amount: string;
  asset?: string;
  memo?: string;
  memoType?: string;
}

export interface BuildPayLinksInput {
  payPageBaseUrl?: string;
  tag?: string;
  destination: string;
  amount: string;
  asset?: string;
  memo?: string;
  memoType?: string;
  requestId?: string;
}

export interface BuiltPayLinks {
  payLink: string | null;
  sep7Uri: string;
  amount: string;
  asset: string;
  memo?: string;
  memoType?: MemoType;
}

/**
 * Builds a shareable Stellar Tags HTTPS checkout link:
 * `<payPageBaseUrl>/pay/<localTag>?amount=...&asset=...&memo=...&memoType=...`
 */
export function buildPaymentLink(input: BuildPaymentLinkInput): string {
  const baseUrl = normalizeHttpUrl(input.baseUrl, DEFAULT_PAY_PAGE_BASE_URL, "Pay Page Base URL", {
    requireHttpsExceptLocalhost: true,
  });
  const localTag = extractLocalTag(input.tag);
  const amount = validateAmount(input.amount);
  const asset = normalizeAsset(input.asset);
  const { memo, memoType } = validateMemo(input.memo, input.memoType);

  const url = new URL(`/pay/${encodeURIComponent(localTag)}`, `${baseUrl}/`);
  url.searchParams.set("amount", amount);
  if (asset !== "XLM") {
    url.searchParams.set("asset", asset);
  }
  if (memo !== undefined) {
    url.searchParams.set("memo", memo);
    if (memoType !== undefined) {
      url.searchParams.set("memoType", memoType);
    }
  }
  if (input.requestId !== undefined && input.requestId.trim() !== "") {
    url.searchParams.set("requestId", input.requestId.trim());
  }

  return url.toString();
}

/**
 * Builds a SEP-0007 `web+stellar:pay` URI for Stellar wallets.
 * Mirrors `stellar-payment-platform/src/utils/paymentLink.js` (`toSep7Uri`).
 */
export function buildSep7Uri(input: BuildSep7UriInput): string {
  const destination = typeof input.destination === "string" ? input.destination.trim().toUpperCase() : "";
  if (!isValidStellarPublicKey(destination)) {
    throw new Error("Destination must be a valid Stellar public key (G...).");
  }

  const amount = validateAmount(input.amount);
  const parsedAsset = parseAsset(input.asset);
  const { memo, memoType } = validateMemo(input.memo, input.memoType);

  const params = new URLSearchParams();
  params.set("destination", destination);
  params.set("amount", amount);

  if (parsedAsset.code !== "XLM" && parsedAsset.issuer) {
    params.set("asset_code", parsedAsset.code);
    params.set("asset_issuer", parsedAsset.issuer);
  }

  if (memo !== undefined) {
    const resolvedType: MemoType = memoType ?? "text";
    const encodedMemo = resolvedType === "hash" ? Buffer.from(memo, "hex").toString("base64") : memo;
    params.set("memo", encodedMemo);
    params.set("memo_type", SEP7_MEMO_TYPES[resolvedType]);
  }

  return `web+stellar:pay?${params.toString()}`;
}

/**
 * Builds both the HTTPS pay link (when a tag is available) and the SEP-7 URI
 * from normalized Stellar parameters.
 */
export function buildPayLinks(input: BuildPayLinksInput): BuiltPayLinks {
  const amount = validateAmount(input.amount);
  const asset = normalizeAsset(input.asset);
  const { memo, memoType } = validateMemo(input.memo, input.memoType);

  const sep7Uri = buildSep7Uri({
    destination: input.destination,
    amount,
    asset,
    memo,
    memoType,
  });

  const payLink =
    input.tag && input.tag.trim() !== ""
      ? buildPaymentLink({
          baseUrl: input.payPageBaseUrl,
          tag: input.tag,
          amount,
          asset,
          memo,
          memoType,
          requestId: input.requestId,
        })
      : null;

  return {
    payLink,
    sep7Uri,
    amount,
    asset,
    memo,
    memoType,
  };
}
