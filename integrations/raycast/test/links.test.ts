import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPayLinks, buildPaymentLink, buildSep7Uri, DEFAULT_PAY_PAGE_BASE_URL } from "../src/lib/links";
import {
  extractLocalTag,
  isValidStellarPublicKey,
  normalizeAsset,
  normalizeStellarTag,
  parseAsset,
  validateAmount,
  validateMemo,
} from "../src/lib/validation";

const VALID_ACCOUNT = "GAF72T5NR2Z4PC5VWV5CRIIIYEQ7GFK6SHDOESZ3U6YJIQKYFMOCO4HV";
const VALID_ISSUER = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

describe("validation helpers", () => {
  it("validates Stellar public keys including StrKey checksum", () => {
    assert.equal(isValidStellarPublicKey(VALID_ACCOUNT), true);
    assert.equal(isValidStellarPublicKey(VALID_ISSUER), true);
    // Altered last character breaks CRC16 checksum
    assert.equal(isValidStellarPublicKey(`${VALID_ACCOUNT.slice(0, -1)}A`), false);
    assert.equal(isValidStellarPublicKey("SAF72T5NR2Z4PC5VWV5CRIIIYEQ7GFK6SHDOESZ3U6YJIQKYFMOCO4HV"), false);
    assert.equal(isValidStellarPublicKey("not-a-key"), false);
  });

  it("normalizes Stellar Tags and extracts local part", () => {
    assert.equal(normalizeStellarTag("  Alice*Stellar-Tags.OnRender.Com "), "alice*stellar-tags.onrender.com");
    assert.equal(normalizeStellarTag("alice"), "alice");
    assert.equal(normalizeStellarTag("alice", "stellar-tags.onrender.com"), "alice*stellar-tags.onrender.com");
    assert.equal(extractLocalTag("Alice*localhost"), "alice");

    assert.throws(() => normalizeStellarTag(""), /required/);
    assert.throws(() => normalizeStellarTag("alice bob"), /whitespace/);
    assert.throws(() => normalizeStellarTag("alice*a*b"), /format/);
    assert.throws(() => normalizeStellarTag("alice/path*domain"), /invalid URL characters/);
  });

  it("validates positive Stellar decimal amounts with up to 7 decimals", () => {
    assert.equal(validateAmount("25"), "25");
    assert.equal(validateAmount(" 0.5 "), "0.5");
    assert.equal(validateAmount("0.0000001"), "0.0000001");

    assert.throws(() => validateAmount("0"), /greater than zero/);
    assert.throws(() => validateAmount("0.0000000"), /greater than zero/);
    assert.throws(() => validateAmount("-10"), /positive decimal/);
    assert.throws(() => validateAmount("1.12345678"), /7 decimal/);
    assert.throws(() => validateAmount("abc"), /positive decimal/);
  });

  it("normalizes and validates native and issued assets", () => {
    assert.equal(normalizeAsset(undefined), "XLM");
    assert.equal(normalizeAsset("native"), "XLM");
    assert.equal(normalizeAsset(" xlm "), "XLM");
    assert.deepEqual(parseAsset("XLM"), { code: "XLM" });

    const usdc = `USDC:${VALID_ISSUER}`;
    assert.equal(normalizeAsset(usdc), usdc);
    assert.deepEqual(parseAsset(usdc), { code: "USDC", issuer: VALID_ISSUER });

    assert.throws(() => normalizeAsset("TOOLONGASSETCODE:GABC"), /1 to 12 alphanumeric/);
    assert.throws(() => normalizeAsset("USDC:GBADKEY"), /valid Stellar public key/);
    assert.throws(() => normalizeAsset("USDC"), /XLM or CODE:ISSUER/);
  });

  it("validates text, id, and hash memos", () => {
    assert.deepEqual(validateMemo("", "text"), {});
    assert.deepEqual(validateMemo("invoice-42", "MEMO_TEXT"), { memo: "invoice-42", memoType: "text" });
    assert.deepEqual(validateMemo("1234567890", "id"), { memo: "1234567890", memoType: "id" });

    const hexHash = "ab".repeat(32);
    assert.deepEqual(validateMemo(hexHash, "hash"), { memo: hexHash, memoType: "hash" });

    // Multi-byte UTF-8 check: 15 two-byte characters = 30 bytes > 28-byte Stellar cap
    assert.throws(() => validateMemo("\u00e9".repeat(15), "text"), /28 UTF-8 bytes/);
    assert.throws(() => validateMemo("18446744073709551616", "id"), /64-bit unsigned integer/);
    assert.throws(() => validateMemo("deadbeef", "hash"), /64-character hexadecimal/);
  });
});

describe("link builders", () => {
  it("builds HTTPS pay links for XLM and issued assets", () => {
    const xlmLink = buildPaymentLink({
      tag: "Alice*stellar-tags.onrender.com",
      amount: "25.5",
      asset: "XLM",
    });
    assert.equal(xlmLink, `${DEFAULT_PAY_PAGE_BASE_URL}/pay/alice?amount=25.5`);

    const usdcLink = buildPaymentLink({
      baseUrl: "http://localhost:3000",
      tag: "bob*localhost",
      amount: "100",
      asset: `USDC:${VALID_ISSUER}`,
      memo: "order-99",
      memoType: "text",
      requestId: "req-123",
    });
    assert.equal(
      usdcLink,
      `http://localhost:3000/pay/bob?amount=100&asset=${encodeURIComponent(`USDC:${VALID_ISSUER}`)}&memo=order-99&memoType=text&requestId=req-123`,
    );
  });

  it("rejects insecure non-localhost HTTP pay page base URLs", () => {
    assert.throws(
      () =>
        buildPaymentLink({
          baseUrl: "http://example.com",
          tag: "alice",
          amount: "10",
        }),
      /HTTPS/,
    );
  });

  it("builds SEP-7 URIs for XLM, issued assets, and all memo types", () => {
    const xlmSep7 = buildSep7Uri({
      destination: VALID_ACCOUNT,
      amount: "15",
      asset: "XLM",
      memo: "coffee",
      memoType: "text",
    });
    assert.equal(xlmSep7, `web+stellar:pay?destination=${VALID_ACCOUNT}&amount=15&memo=coffee&memo_type=MEMO_TEXT`);

    const hexHash = "01".repeat(32);
    const expectedBase64Hash = Buffer.from(hexHash, "hex").toString("base64");
    const issuedSep7 = buildSep7Uri({
      destination: VALID_ACCOUNT,
      amount: "42.125",
      asset: `USDC:${VALID_ISSUER}`,
      memo: hexHash,
      memoType: "hash",
    });
    const parsed = new URL(issuedSep7);
    assert.equal(parsed.protocol, "web+stellar:");
    assert.equal(parsed.searchParams.get("destination"), VALID_ACCOUNT);
    assert.equal(parsed.searchParams.get("amount"), "42.125");
    assert.equal(parsed.searchParams.get("asset_code"), "USDC");
    assert.equal(parsed.searchParams.get("asset_issuer"), VALID_ISSUER);
    assert.equal(parsed.searchParams.get("memo"), expectedBase64Hash);
    assert.equal(parsed.searchParams.get("memo_type"), "MEMO_HASH");
  });

  it("builds both pay link and SEP-7 URI together, or SEP-7 only without tag", () => {
    const both = buildPayLinks({
      tag: "alice*localhost",
      destination: VALID_ACCOUNT,
      amount: "5",
      asset: "XLM",
    });
    assert.equal(both.payLink, "https://stellar-tags.vercel.app/pay/alice?amount=5");
    assert.equal(both.sep7Uri, `web+stellar:pay?destination=${VALID_ACCOUNT}&amount=5`);

    const sep7Only = buildPayLinks({
      destination: VALID_ACCOUNT,
      amount: "5",
      asset: "XLM",
    });
    assert.equal(sep7Only.payLink, null);
    assert.equal(sep7Only.sep7Uri, `web+stellar:pay?destination=${VALID_ACCOUNT}&amount=5`);
  });
});
