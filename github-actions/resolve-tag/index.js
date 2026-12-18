const core = require("@actions/core");

async function resolveTag({ tag, apiBaseUrl, fetchImpl = fetch }) {
  if (!tag || !tag.trim()) {
    throw new Error("Input \"tag\" must not be empty.");
  }
  const base = (apiBaseUrl || "https://stellar-tags.onrender.com").replace(/\/+$/, "");
  const url = `${base}/federation?q=${encodeURIComponent(tag.trim())}&type=name`;

  const res = await fetchImpl(url, { headers: { Accept: "application/json" } });
  if (res.status === 404) {
    throw new Error(`Unknown Stellar Tag "${tag}": tag not found (404).`);
  }

  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error(`Invalid JSON response from federation server (HTTP ${res.status}).`);
  }

  if (!res.ok) {
    const msg = body?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Failed to resolve Stellar Tag "${tag}": ${msg}`);
  }

  if (!body.account_id) {
    throw new Error(`Federation response for "${tag}" did not include an account_id.`);
  }

  return {
    accountId: body.account_id,
    memo: body.memo != null ? String(body.memo) : "",
    memoType: body.memo_type != null ? String(body.memo_type) : ""
  };
}

async function run() {
  try {
    const tag = core.getInput("tag", { required: true });
    const apiBaseUrl = core.getInput("api-base-url") || "https://stellar-tags.onrender.com";
    const result = await resolveTag({ tag, apiBaseUrl });
    core.setOutput("account-id", result.accountId);
    core.setOutput("memo", result.memo);
    core.setOutput("memo-type", result.memoType);
  } catch (err) {
    core.setFailed(err.message);
  }
}

if (require.main === module) run();
module.exports = { resolveTag, run };
