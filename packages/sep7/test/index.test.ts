import test from "node:test";
import assert from "node:assert/strict";
import { buildPayUri, parsePayUri } from "../dist/index.js";

const G = `G${"A".repeat(55)}`;

test("round trips every SEP-7 field combination", () => {
  const options = { destination: G, amount: "0.005", assetCode: "USDC", assetIssuer: G, memo: "12", memoType: "id" as const };
  assert.deepEqual(parsePayUri(buildPayUri(options)), options);
});

test("rejects invalid destination, amount, and asset", () => {
  assert.throws(() => buildPayUri({ destination: "bad", amount: "1" }));
  assert.throws(() => buildPayUri({ destination: G, amount: "1.12345678" }));
  assert.throws(() => buildPayUri({ destination: G, assetCode: "TOOLONGASSETCODE", assetIssuer: G }));
});
