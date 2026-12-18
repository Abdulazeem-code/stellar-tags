const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveTag } = require("./index");

test("resolves a valid Stellar tag with memo", async () => {
  const mockFetch = async (url) => {
    assert.equal(url, "https://stellar-tags.onrender.com/federation?q=alice*example.com&type=name");
    return {
      ok: true,
      status: 200,
      json: async () => ({
        stellar_address: "alice*example.com",
        account_id: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
        memo_type: "text",
        memo: "bounty-42"
      })
    };
  };
  const out = await resolveTag({ tag: "alice*example.com", fetchImpl: mockFetch });
  assert.equal(out.accountId, "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7");
  assert.equal(out.memoType, "text");
  assert.equal(out.memo, "bounty-42");
});

test("resolves a valid Stellar tag without memo", async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      stellar_address: "bob*example.com",
      account_id: "GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR"
    })
  });
  const out = await resolveTag({ tag: "bob*example.com", apiBaseUrl: "https://custom.test", fetchImpl: mockFetch });
  assert.equal(out.accountId, "GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR");
  assert.equal(out.memo, "");
  assert.equal(out.memoType, "");
});

test("fails with a clear error message on 404 unknown tag", async () => {
  const mockFetch = async () => ({
    ok: false,
    status: 404,
    json: async () => ({ success: false, error: { code: "NOT_FOUND", message: "Tag not found" } })
  });
  await assert.rejects(
    () => resolveTag({ tag: "unknown*example.com", fetchImpl: mockFetch }),
    /Unknown Stellar Tag "unknown\*example\.com": tag not found \(404\)/
  );
});
