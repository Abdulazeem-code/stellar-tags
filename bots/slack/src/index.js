import "dotenv/config";
import { App } from "@slack/bolt";
import QRCode from "qrcode";
import { parseCommand, validateTag, validateAmount, buildReply } from "./commands.js";

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  signingSecret: process.env.SLACK_SIGNING_SECRET,
  socketMode: process.env.SOCKET_MODE === "true",
  appToken: process.env.SLACK_APP_TOKEN,
});

app.command("/stellartag", async ({ ack, respond, command }) => {
  await ack();
  try {
    const parsed = parseCommand(command.text);
    validateTag(parsed.tag);
    if (parsed.command === "pay") validateAmount(parsed.amount);

    const base = process.env.STELLAR_TAGS_API_BASE || "https://stellar-tags.onrender.com";
    const query = encodeURIComponent(parsed.tag.replace("*", "*"));
    const response = await fetch(`${base}/federation?q=${query}&type=name`);
    if (!response.ok) throw new Error(response.status === 404 ? "Stellar tag not found" : "Federation lookup failed");
    const federation = await response.json();
    let blocks;
    if (parsed.command === "pay") {
      const text = buildReply(parsed, federation, process.env.STELLAR_TAGS_DASHBOARD_URL || "https://stellar-tags.onrender.com");
      const qr = await QRCode.toDataURL(text.match(/SEP-7: ([^ \n]+)/)?.[1] || "");
      blocks = [{ type: "section", text: { type: "mrkdwn", text } }, { type: "image", image_url: qr, alt_text: "Payment QR code" }];
    } else {
      blocks = [{ type: "section", text: { type: "mrkdwn", text: buildReply(parsed, federation, "") } }];
    }
    await respond({ text: blocks[0].text.text, blocks, response_type: "ephemeral" });
  } catch (error) {
    await respond({ text: error.message, response_type: "ephemeral" });
  }
});

if (process.env.NODE_ENV !== "test") {
  await app.start(process.env.PORT ? Number(process.env.PORT) : 3000);
}

