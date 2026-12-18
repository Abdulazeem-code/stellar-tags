const fs = require("fs");

function getInput(name, required = false) {
  const key = "INPUT_" + name.replace(/ /g, "_").toUpperCase();
  const val = (process.env[key] || "").trim();
  if (required && !val) throw new Error(`Input required and not supplied: ${name}`);
  return val;
}

function setOutput(name, value) {
  const outFile = process.env.GITHUB_OUTPUT;
  const strVal = value == null ? "" : String(value);
  if (outFile) {
    fs.appendFileSync(outFile, `${name}=${strVal}\n`);
  } else {
    console.log(`::set-output name=${name}::${strVal}`);
  }
}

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
    const tag = getInput("tag", true);
    const apiBaseUrl = getInput("api-base-url") || "https://stellar-tags.onrender.com";
    const result = await resolveTag({ tag, apiBaseUrl });
    setOutput("account-id", result.accountId);
    setOutput("memo", result.memo);
    setOutput("memo-type", result.memoType);
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exitCode = 1;
  }
}

if (require.main === module) run();
module.exports = { resolveTag, run };
