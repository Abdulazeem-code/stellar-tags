import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_API_BASE_URL,
  fetchStellarToml,
  lookupAddress,
  resolveInput,
  resolveTag,
  reverseResolveAddress,
  StellarTagsApiError,
} from "../src/lib/api";

const VALID_ACCOUNT = "GAF72T5NR2Z4PC5VWV5CRIIIYEQ7GFK6SHDOESZ3U6YJIQKYFMOCO4HV";
const SECOND_ACCOUNT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

function mockJsonResponse(status: number, body: unknown, statusText = "OK"): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Stellar Tags public API client", () => {
  it("resolves a Stellar Tag via SEP-0002 federation with optional memo", async () => {
    const calls: string[] = [];
    const fetchMock: typeof fetch = async (input) => {
      calls.push(String(input));
      return mockJsonResponse(200, {
        stellar_address: "alice*stellar-tags.onrender.com",
        account_id: VALID_ACCOUNT,
        memo_type: "text",
        memo: "invoice-101",
      });
    };

    const result = await resolveTag("Alice*stellar-tags.onrender.com", { fetchImpl: fetchMock });
    assert.equal(calls[0], `${DEFAULT_API_BASE_URL}/federation?q=alice*stellar-tags.onrender.com&type=name`);
    assert.deepEqual(result, {
      tag: "alice*stellar-tags.onrender.com",
      stellarAddress: "alice*stellar-tags.onrender.com",
      accountId: VALID_ACCOUNT,
      memo: "invoice-101",
      memoType: "text",
    });
  });

  it("supports /api/v1 base URLs and defaultDomain on bare tags", async () => {
    const calls: string[] = [];
    const fetchMock: typeof fetch = async (input) => {
      calls.push(String(input));
      return mockJsonResponse(200, {
        stellar_address: VALID_ACCOUNT,
        account_id: VALID_ACCOUNT,
      });
    };

    const result = await resolveTag("alice", {
      apiBaseUrl: "https://stellar-tags.onrender.com/api/v1/",
      defaultDomain: "stellar-tags.onrender.com",
      fetchImpl: fetchMock,
    });
    assert.equal(
      calls[0],
      "https://stellar-tags.onrender.com/api/v1/federation?q=alice*stellar-tags.onrender.com&type=name",
    );
    assert.equal(result.accountId, VALID_ACCOUNT);
    assert.equal(result.memo, undefined);
  });

  it("throws structured NOT_FOUND error when tag returns 404", async () => {
    const fetchMock: typeof fetch = async () =>
      mockJsonResponse(
        404,
        {
          success: false,
          error: { code: "NOT_FOUND", message: "Name tag not found" },
          correlation_id: "req-404",
        },
        "Not Found",
      );

    await assert.rejects(
      () => resolveTag("missing*localhost", { fetchImpl: fetchMock }),
      (err: unknown) => {
        assert.ok(err instanceof StellarTagsApiError);
        assert.equal(err.code, "NOT_FOUND");
        assert.equal(err.status, 404);
        assert.equal(err.message, "Name tag not found");
        assert.equal(err.correlationId, "req-404");
        return true;
      },
    );
  });

  it("handles reverse federation (type=id) and /lookup", async () => {
    const calls: string[] = [];
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/federation?")) {
        return mockJsonResponse(200, {
          stellar_address: "alice*localhost",
          account_id: VALID_ACCOUNT,
          memo_type: "id",
          memo: "42",
        });
      }
      return mockJsonResponse(200, {
        username: "alice*localhost",
        address: VALID_ACCOUNT,
      });
    };

    const reverse = await reverseResolveAddress(VALID_ACCOUNT, { fetchImpl: fetchMock });
    assert.equal(calls[0], `${DEFAULT_API_BASE_URL}/federation?q=${VALID_ACCOUNT}&type=id`);
    assert.equal(reverse.memo, "42");
    assert.equal(reverse.memoType, "id");

    const lookup = await lookupAddress(VALID_ACCOUNT, { fetchImpl: fetchMock });
    assert.equal(calls[1], `${DEFAULT_API_BASE_URL}/lookup?address=${VALID_ACCOUNT}`);
    assert.deepEqual(lookup, { username: "alice*localhost", address: VALID_ACCOUNT });
  });

  it("fetches /.well-known/stellar.toml from origin even when /api/v1 is configured", async () => {
    const calls: string[] = [];
    const fetchMock: typeof fetch = async (input) => {
      calls.push(String(input));
      return new Response(
        [
          'FEDERATION_SERVER="https://stellar-tags.onrender.com/federation"',
          'NETWORK_PASSPHRASE="Test SDF Network ; September 2015"',
        ].join("\n"),
        { status: 200, headers: { "Content-Type": "text/plain" } },
      );
    };

    const info = await fetchStellarToml({
      apiBaseUrl: "https://stellar-tags.onrender.com/api/v1",
      fetchImpl: fetchMock,
    });
    assert.equal(calls[0], "https://stellar-tags.onrender.com/.well-known/stellar.toml");
    assert.equal(info.federationServer, "https://stellar-tags.onrender.com/federation");
    assert.equal(info.networkPassphrase, "Test SDF Network ; September 2015");
  });

  it("resolves a G... address via unified resolveInput combining /lookup and /federation", async () => {
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/lookup?")) {
        return mockJsonResponse(200, { username: "treasury*localhost", address: SECOND_ACCOUNT });
      }
      if (url.includes("/federation?")) {
        return mockJsonResponse(200, {
          stellar_address: "treasury*localhost*localhost",
          account_id: SECOND_ACCOUNT,
          memo_type: "text",
          memo: "memo-99",
        });
      }
      return mockJsonResponse(404, { success: false, error: { code: "NOT_FOUND", message: "Not found" } });
    };

    const resolved = await resolveInput(SECOND_ACCOUNT, { fetchImpl: fetchMock });
    assert.deepEqual(resolved, {
      query: SECOND_ACCOUNT,
      kind: "address",
      tag: "treasury*localhost",
      stellarAddress: "treasury*localhost",
      accountId: SECOND_ACCOUNT,
      memo: "memo-99",
      memoType: "text",
    });
  });

  it("wraps network errors and timeouts cleanly", async () => {
    const networkFailure: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };

    await assert.rejects(
      () => resolveTag("alice", { fetchImpl: networkFailure }),
      (err: unknown) => {
        assert.ok(err instanceof StellarTagsApiError);
        assert.equal(err.code, "NETWORK_ERROR");
        return true;
      },
    );

    const slowFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason ?? new Error("Aborted"));
        });
      });

    await assert.rejects(
      () => lookupAddress(VALID_ACCOUNT, { fetchImpl: slowFetch, timeoutMs: 25 }),
      (err: unknown) => {
        assert.ok(err instanceof StellarTagsApiError);
        assert.equal(err.code, "TIMEOUT");
        return true;
      },
    );
  });
});
