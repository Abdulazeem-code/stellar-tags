export function parseCommand(text = "") {
  const parts = text.trim().split(/\s+/);
  const command = parts.shift()?.toLowerCase();
  if (command === "resolve") {
    const tag = parts.shift();
    if (!tag || parts.length) throw new Error("Usage: /stellartag resolve <tag>");
    return { command, tag };
  }
  if (command === "pay") {
    const [tag, amount, asset] = parts;
    if (!tag || !amount || parts.length > 3) {
      throw new Error("Usage: /stellartag pay <tag> <amount> [asset]");
    }
    return { command, tag, amount, asset: asset || "XLM" };
  }
  throw new Error("Usage: /stellartag resolve <tag> or /stellartag pay <tag> <amount> [asset]");
}

export function validateTag(tag) {
  if (!/^[a-zA-Z0-9_-]+\*[a-zA-Z0-9.-]+$/.test(tag)) {
    throw new Error("Invalid Stellar tag");
  }
}

export function validateAmount(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) throw new Error("Amount must be positive");
  if (!/^\d+(?:\.\d{1,7})?$/.test(amount)) throw new Error("Amount has more than 7 decimal places");
  return amount;
}

export function buildSep7({ destination, amount, asset = "XLM", memo, memoType }) {
  const params = new URLSearchParams({ destination });
  if (amount) params.set("amount", amount);
  if (asset !== "XLM") params.set("asset_code", asset);
  if (memo) {
    params.set("memo", memo);
    params.set("memo_type", memoType || "MEMO_TEXT");
  }
  return `web+stellar:pay?${params.toString()}`;
}

export function buildReply(parsed, federation, dashboardBase) {
  if (parsed.command === "resolve") {
    return `*${parsed.tag}*\nAccount: \`${federation.account_id}\`${federation.memo ? `\nMemo: ${federation.memo}` : ""}`;
  }
  const sep7 = buildSep7({
    destination: federation.account_id,
    amount: parsed.amount,
    asset: parsed.asset,
    memo: federation.memo,
  });
  return `*Payment for ${parsed.tag}*\nSEP-7: ${sep7}\nDashboard: ${dashboardBase}/pay/${encodeURIComponent(parsed.tag)}`;
}
