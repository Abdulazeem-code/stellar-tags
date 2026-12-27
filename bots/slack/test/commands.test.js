import test from "node:test";
import assert from "node:assert/strict";
import { parseCommand, validateTag, validateAmount, buildSep7, buildReply } from "../src/commands.js";

test("parses resolve and pay commands", () => {
  assert.deepEqual(parseCommand("resolve alice*example.com"), { command: "resolve", tag: "alice*example.com" });
  assert.deepEqual(parseCommand("pay alice*example.com 12.5 USDC"), { command: "pay", tag: "alice*example.com", amount: "12.5", asset: "USDC" });
});

test("rejects invalid command and amount", () => {
  assert.throws(() => parseCommand("pay only"), /Usage/);
  assert.throws(() => validateTag("alice"), /Invalid/);
  assert.throws(() => validateAmount("0"), /positive/);
  assert.throws(() => validateAmount("1.12345678"), /7 decimal/);
});

test("builds SEP-7 and ephemeral reply", () => {
  const uri = buildSep7({ destination: "GABC", amount: "12.5", asset: "XLM" });
  assert.equal(uri, "web+stellar:pay?destination=GABC&amount=12.5");
  const reply = buildReply(
    { command: "pay", tag: "alice*example.com", amount: "12.5", asset: "XLM" },
    { account_id: "GABC" },
    "https://example.com",
  );
  assert.match(reply, /SEP-7:/);
  assert.match(reply, /Dashboard:/);
});
