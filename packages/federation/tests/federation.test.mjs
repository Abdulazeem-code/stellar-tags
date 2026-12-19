import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_BASE_URL,
  FederationError,
  HttpError,
  NetworkError,
  ValidationError,
  discoverFederationServer,
  isValidStellarAddress,
  lookupAddress,
  parseTag,
  resolveTag,
} from "../dist/index.js";

// Valid Stellar Ed25519 public key (RFC 4648 base32 + version 0x30 + CRC16-XMODEM).
const VALID_ADDRESS = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("validation helpers", () => {
  it("validates Stellar G... addresses using base32 + CRC16 checksum", () => {
    assert.equal(isValidStellarAddress(VALID_ADDRESS), true);
    assert.equal(isValidStellarAddress("not-an-address"), false);
    assert.equal(
      isValidStellarAddress("S" + VALID_ADDRESS.slice(1)),
      false,
    );
    // Flip the final checksum character.
    const badChecksum = VALID_ADDRESS.slice(0, -1) + (VALID_ADDRESS.endsWith("7") ? "6" : "7");
    assert.equal(isValidStellarAddress(badChecksum), false);
    assert.equal(isValidStellarAddress(VALID_ADDRESS.slice(0, 55)), false);
  });

  it("parses and normalizes valid tags and rejects invalid formats", () => {
    assert.deepEqual(parseTag("Alice*Example.COM"), {
      name: "alice",
      domain: "example.com",
    });
    assert.deepEqual(parseTag("bob*localhost"), {
      name: "bob",
      domain: "localhost",
    });
    assert.throws(() => parseTag("missing-domain"), ValidationError);
    assert.throws(() => parseTag("*example.com"), ValidationError);
    assert.throws(() => parseTag("alice*"), ValidationError);
    assert.throws(() => parseTag("alice*bob*example.com"), ValidationError);
    assert.throws(() => parseTag("bad name*example.com"), ValidationError);
  });
});

describe("discoverFederationServer", () => {
  it("parses FEDERATION_SERVER from stellar.toml", async () => {
    const calls = [];
    const mockFetch = async (url) => {
      calls.push(url);
      return new Response(
        [
          "# comment line",
          'NETWORK_PASSPHRASE="Test SDF Network ; September 2015"',
          "FEDERATION_SERVER = 'https://stellar-tags.onrender.com/federation/'",
          "[[CURRENCIES]]",
          'FEDERATION_SERVER = "https://ignored.example.com/federation"',
        ].join("\n"),
        { status: 200 },
      );
    };

    const server = await discoverFederationServer("example.com", { fetch: mockFetch });
    assert.equal(server, "https://stellar-tags.onrender.com/federation");
    assert.deepEqual(calls, ["https://example.com/.well-known/stellar.toml"]);
  });

  it("throws when FEDERATION_SERVER is missing from stellar.toml", async () => {
    const mockFetch = async () =>
      new Response('NETWORK_PASSPHRASE="Test SDF Network ; September 2015"\n', { status: 200 });

    await assert.rejects(
      () => discoverFederationServer("example.com", { fetch: mockFetch }),
      (err) => {
        assert.ok(err instanceof FederationError);
        assert.equal(err.code, "MISSING_FEDERATION_SERVER");
        return true;
      },
    );
  });

  it("ignores FEDERATION_SERVER inside a TOML subsection", async () => {
    const mockFetch = async () =>
      new Response(
        '[SECTION]\nFEDERATION_SERVER="https://wrong.example.com/federation"\n',
        { status: 200 },
      );

    await assert.rejects(
      () => discoverFederationServer("example.com", { fetch: mockFetch }),
      (err) => err instanceof FederationError && err.code === "MISSING_FEDERATION_SERVER",
    );
  });

  it("rejects invalid domain", async () => {
    await assert.rejects(
      () => discoverFederationServer("not a domain"),
      ValidationError,
    );
  });
});

describe("resolveTag", () => {
  it("resolves a tag with explicit baseUrl including memo", async () => {
    const calls = [];
    const mockFetch = async (url) => {
      calls.push(url);
      return jsonResponse({
        stellar_address: "alice*stellartags.xyz",
        account_id: VALID_ADDRESS,
        memo_type: "text",
        memo: "order-42",
      });
    };

    const result = await resolveTag("Alice*stellartags.xyz", {
      baseUrl: "https://stellar-tags.onrender.com/",
      fetch: mockFetch,
    });

    assert.deepEqual(calls, [
      "https://stellar-tags.onrender.com/federation?q=alice*stellartags.xyz&type=name".replace(
        "alice*stellartags.xyz",
        encodeURIComponent("alice*stellartags.xyz"),
      ),
    ]);
    assert.deepEqual(result, {
      accountId: VALID_ADDRESS,
      stellarAddress: "alice*stellartags.xyz",
      memo: "order-42",
      memoType: "text",
    });
  });

  it("discovers FEDERATION_SERVER from stellar.toml when baseUrl is omitted", async () => {
    const calls = [];
    const mockFetch = async (url) => {
      calls.push(url);
      if (url === "https://example.com/.well-known/stellar.toml") {
        return new Response('FEDERATION_SERVER="https://fed.example.com/federation"\n', {
          status: 200,
        });
      }
      return jsonResponse({ account_id: VALID_ADDRESS });
    };

    const result = await resolveTag("alice*example.com", { fetch: mockFetch });
    assert.deepEqual(calls, [
      "https://example.com/.well-known/stellar.toml",
      `https://fed.example.com/federation?q=${encodeURIComponent("alice*example.com")}&type=name`,
    ]);
    assert.deepEqual(result, { accountId: VALID_ADDRESS });
  });

  it("returns null on 404", async () => {
    const mockFetch = async () => jsonResponse({ detail: "Not found" }, 404);
    const result = await resolveTag("missing*example.com", {
      baseUrl: DEFAULT_BASE_URL,
      fetch: mockFetch,
    });
    assert.equal(result, null);
  });

  it("throws HttpError on 5xx and 4xx responses", async () => {
    const mock500 = async () =>
      jsonResponse(
        {
          success: false,
          error: { code: "INTERNAL_ERROR", message: "Database unavailable" },
        },
        500,
      );
    await assert.rejects(
      () => resolveTag("alice*example.com", { baseUrl: DEFAULT_BASE_URL, fetch: mock500 }),
      (err) => {
        assert.ok(err instanceof HttpError);
        assert.equal(err.status, 500);
        assert.equal(err.code, "INTERNAL_ERROR");
        assert.equal(err.message, "Database unavailable");
        return true;
      },
    );

    const mock400 = async () =>
      jsonResponse(
        {
          success: false,
          error: { code: "INVALID_INPUT", message: "Bad query" },
        },
        400,
      );
    await assert.rejects(
      () => resolveTag("alice*example.com", { baseUrl: DEFAULT_BASE_URL, fetch: mock400 }),
      (err) => {
        assert.ok(err instanceof HttpError);
        assert.equal(err.status, 400);
        assert.equal(err.code, "INVALID_INPUT");
        return true;
      },
    );
  });

  it("throws NetworkError on timeout", async () => {
    const slowFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });

    await assert.rejects(
      () =>
        resolveTag("alice*example.com", {
          baseUrl: DEFAULT_BASE_URL,
          timeoutMs: 25,
          fetch: slowFetch,
        }),
      (err) => {
        assert.ok(err instanceof NetworkError);
        assert.equal(err.isTimeout, true);
        assert.equal(err.code, "TIMEOUT");
        return true;
      },
    );
  });

  it("throws NetworkError on transport failure", async () => {
    const failingFetch = async () => {
      throw new TypeError("fetch failed");
    };

    await assert.rejects(
      () =>
        resolveTag("alice*example.com", {
          baseUrl: DEFAULT_BASE_URL,
          fetch: failingFetch,
        }),
      (err) => {
        assert.ok(err instanceof NetworkError);
        assert.equal(err.isTimeout, false);
        assert.equal(err.code, "NETWORK_ERROR");
        return true;
      },
    );
  });

  it("throws ValidationError for invalid tag", async () => {
    await assert.rejects(() => resolveTag("not-a-tag"), ValidationError);
  });
});

describe("lookupAddress", () => {
  it("returns the primary tag for a valid address", async () => {
    const calls = [];
    const mockFetch = async (url) => {
      calls.push(url);
      return jsonResponse({ username: "alice*stellartags.xyz", address: VALID_ADDRESS });
    };

    const tag = await lookupAddress(VALID_ADDRESS, { fetch: mockFetch });
    assert.equal(tag, "alice*stellartags.xyz");
    assert.deepEqual(calls, [`${DEFAULT_BASE_URL}/lookup?address=${VALID_ADDRESS}`]);
  });

  it("returns null on 404", async () => {
    const mockFetch = async () => jsonResponse({ detail: "Not found" }, 404);
    const tag = await lookupAddress(VALID_ADDRESS, { fetch: mockFetch });
    assert.equal(tag, null);
  });

  it("throws ValidationError for invalid address", async () => {
    await assert.rejects(() => lookupAddress("GBAD"), ValidationError);
  });

  it("throws HttpError on server error", async () => {
    const mockFetch = async () =>
      jsonResponse({ success: false, error: { code: "UPSTREAM_ERROR", message: "Oops" } }, 502);
    await assert.rejects(
      () => lookupAddress(VALID_ADDRESS, { fetch: mockFetch }),
      (err) => err instanceof HttpError && err.status === 502 && err.code === "UPSTREAM_ERROR",
    );
  });
});
