import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_BASE_URL,
  StellarTagsError,
  buildPaymentRequestMessage,
  cancelPaymentRequest,
  createPaymentRequest,
  getPaymentRequest,
  validateAmount,
} from "../dist/index.js";

const SAMPLE_ADDRESS = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const SAMPLE_SIGNATURE = "c2FtcGxlLXNpZ25hdHVyZQ==";
const SAMPLE_REQUEST = {
  id: "2c80a413-18d7-5a51-990e-449b21996106",
  tag: "alice*stellartags.xyz",
  destination: SAMPLE_ADDRESS,
  amount: "25",
  asset: "XLM",
  memoType: "text",
  memo: "invoice-42",
  description: "Order #42",
  status: "pending",
  expiresAt: "2026-11-25T12:00:00.000Z",
  paidAt: null,
  transactionHash: null,
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("helpers", () => {
  it("builds lowercase SEP-53 payment request message", () => {
    assert.equal(
      buildPaymentRequestMessage("Alice*StellarTags.XYZ"),
      "payment-request:alice*stellartags.xyz",
    );
    assert.throws(() => buildPaymentRequestMessage("  "), StellarTagsError);
  });

  it("validates amounts as positive decimal strings with at most 7 decimal places", () => {
    assert.equal(validateAmount("25"), "25");
    assert.equal(validateAmount("0.0000001"), "0.0000001");
    assert.equal(validateAmount("100.1234567"), "100.1234567");

    for (const bad of [
      25,
      0.5,
      "",
      "0",
      "0.0000000",
      "-5",
      "1.12345678",
      "1e5",
      "abc",
      "NaN",
    ]) {
      assert.throws(() => validateAmount(bad), (err) => {
        assert.ok(err instanceof StellarTagsError);
        assert.equal(err.code, "INVALID_INPUT");
        return true;
      });
    }
  });
});

describe("createPaymentRequest", () => {
  it("sends exact URL, method, headers, body, and maps response", async () => {
    const signedMessages = [];
    let captured;
    const mockFetch = async (url, init) => {
      captured = { url, init };
      return jsonResponse(
        {
          ok: true,
          data: SAMPLE_REQUEST,
          link: "https://stellar-tags.onrender.com/pay/alice?amount=25",
          sep7: "web+stellar:pay?destination=G...&amount=25",
        },
        201,
      );
    };

    const result = await createPaymentRequest(
      {
        tag: "Alice*stellartags.xyz",
        amount: "25",
        memo: "invoice-42",
        memoType: "text",
        description: "Order #42",
        expiresAt: "2026-11-25T12:00:00.000Z",
      },
      {
        baseUrl: "https://stellar-tags.onrender.com/",
        fetch: mockFetch,
        signer: async (message) => {
          signedMessages.push(message);
          return { signature: SAMPLE_SIGNATURE, address: SAMPLE_ADDRESS };
        },
      },
    );

    assert.deepEqual(signedMessages, ["payment-request:alice*stellartags.xyz"]);
    assert.equal(captured.url, `${DEFAULT_BASE_URL}/payment-requests`);
    assert.equal(captured.init.method, "POST");
    assert.equal(captured.init.headers["Content-Type"], "application/json");
    assert.equal(captured.init.headers["X-Stellar-Signature"], SAMPLE_SIGNATURE);
    assert.equal(captured.init.headers["X-Stellar-Signer"], SAMPLE_ADDRESS);
    assert.ok(
      typeof captured.init.headers["Idempotency-Key"] === "string" &&
        captured.init.headers["Idempotency-Key"].length > 0,
    );
    assert.deepEqual(JSON.parse(captured.init.body), {
      tag: "alice*stellartags.xyz",
      amount: "25",
      asset: "XLM",
      memo: "invoice-42",
      memoType: "text",
      description: "Order #42",
      expiresAt: "2026-11-25T12:00:00.000Z",
    });
    assert.deepEqual(result, {
      data: SAMPLE_REQUEST,
      link: "https://stellar-tags.onrender.com/pay/alice?amount=25",
      sep7: "web+stellar:pay?destination=G...&amount=25",
    });
  });

  it("rejects float amounts before calling signer or fetch", async () => {
    let called = false;
    await assert.rejects(
      () =>
        createPaymentRequest(
          { tag: "alice*stellartags.xyz", amount: 25.5 },
          {
            signer: async () => {
              called = true;
              return { signature: SAMPLE_SIGNATURE, address: SAMPLE_ADDRESS };
            },
            fetch: async () => {
              called = true;
              return jsonResponse({});
            },
          },
        ),
      (err) => err instanceof StellarTagsError && err.code === "INVALID_INPUT",
    );
    assert.equal(called, false);
  });
});

describe("getPaymentRequest", () => {
  it("fetches and maps a payment request by ID", async () => {
    let captured;
    const mockFetch = async (url, init) => {
      captured = { url, init };
      return jsonResponse({ ok: true, data: { ...SAMPLE_REQUEST, status: "paid" } });
    };

    const result = await getPaymentRequest(SAMPLE_REQUEST.id, { fetch: mockFetch });
    assert.equal(captured.url, `${DEFAULT_BASE_URL}/payment-requests/${SAMPLE_REQUEST.id}`);
    assert.equal(captured.init.method, "GET");
    assert.equal(result.status, "paid");
    assert.equal(result.id, SAMPLE_REQUEST.id);
  });
});

describe("cancelPaymentRequest", () => {
  it("fetches tag when omitted, signs message, and posts cancel with exact headers", async () => {
    const calls = [];
    const signedMessages = [];
    const mockFetch = async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers });
      if (init.method === "GET") {
        return jsonResponse({ ok: true, data: SAMPLE_REQUEST });
      }
      return jsonResponse({ ok: true, data: { ...SAMPLE_REQUEST, status: "cancelled" } });
    };

    const result = await cancelPaymentRequest(SAMPLE_REQUEST.id, {
      fetch: mockFetch,
      signer: async (message) => {
        signedMessages.push(message);
        return { signature: SAMPLE_SIGNATURE, address: SAMPLE_ADDRESS };
      },
    });

    assert.deepEqual(signedMessages, ["payment-request:alice*stellartags.xyz"]);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, "GET");
    assert.equal(calls[0].url, `${DEFAULT_BASE_URL}/payment-requests/${SAMPLE_REQUEST.id}`);
    assert.equal(calls[1].method, "POST");
    assert.equal(
      calls[1].url,
      `${DEFAULT_BASE_URL}/payment-requests/${SAMPLE_REQUEST.id}/cancel`,
    );
    assert.equal(calls[1].headers["X-Stellar-Signature"], SAMPLE_SIGNATURE);
    assert.equal(calls[1].headers["X-Stellar-Signer"], SAMPLE_ADDRESS);
    assert.equal(result.status, "cancelled");
  });

  it("skips GET when tag option is provided", async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url, method: init.method });
      return jsonResponse({ ok: true, data: { ...SAMPLE_REQUEST, status: "cancelled" } });
    };

    const result = await cancelPaymentRequest(SAMPLE_REQUEST.id, {
      tag: "Alice*stellartags.xyz",
      fetch: mockFetch,
      signer: async () => ({ signature: SAMPLE_SIGNATURE, address: SAMPLE_ADDRESS }),
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "POST");
    assert.equal(result.status, "cancelled");
  });
});

describe("API error mapping", () => {
  const errorCases = [
    [400, "INVALID_INPUT", "Malformed query"],
    [401, "UNAUTHENTICATED", "Signature verification failed"],
    [403, "FORBIDDEN", "Reserved name"],
    [404, "NOT_FOUND", "Payment request not found"],
    [405, "METHOD_NOT_ALLOWED", "Method not allowed"],
    [409, "CONFLICT", "Memo already used"],
    [413, "PAYLOAD_TOO_LARGE", "Payload too large"],
    [415, "UNSUPPORTED_MEDIA_TYPE", "Expected application/json"],
    [422, "VALIDATION_FAILED", "Invalid amount"],
    [429, "RATE_LIMITED", "Rate limit exceeded"],
    [500, "INTERNAL_ERROR", "Internal error"],
    [502, "UPSTREAM_ERROR", "Horizon unavailable"],
    [503, "SERVICE_UNAVAILABLE", "Database unreachable"],
  ];

  for (const [status, code, message] of errorCases) {
    it(`maps ${status} ${code} to StellarTagsError`, async () => {
      const mockFetch = async () =>
        jsonResponse(
          {
            success: false,
            error: {
              code,
              message,
              details: [{ field: "amount", message }],
            },
            correlation_id: "corr-123",
            ...(status >= 500 ? { reference_id: "ref-456" } : {}),
          },
          status,
        );

      await assert.rejects(
        () => getPaymentRequest(SAMPLE_REQUEST.id, { fetch: mockFetch }),
        (err) => {
          assert.ok(err instanceof StellarTagsError);
          assert.equal(err.code, code);
          assert.equal(err.message, message);
          assert.equal(err.status, status);
          assert.deepEqual(err.details, [{ field: "amount", message }]);
          assert.equal(err.correlationId, "corr-123");
          if (status >= 500) {
            assert.equal(err.referenceId, "ref-456");
          }
          return true;
        },
      );
    });
  }

  it("maps timeout and network failures to StellarTagsError", async () => {
    const slowFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });

    await assert.rejects(
      () => getPaymentRequest(SAMPLE_REQUEST.id, { timeoutMs: 25, fetch: slowFetch }),
      (err) => err instanceof StellarTagsError && err.code === "TIMEOUT",
    );

    const brokenFetch = async () => {
      throw new TypeError("fetch failed");
    };
    await assert.rejects(
      () => getPaymentRequest(SAMPLE_REQUEST.id, { fetch: brokenFetch }),
      (err) => err instanceof StellarTagsError && err.code === "NETWORK_ERROR",
    );
  });
});
