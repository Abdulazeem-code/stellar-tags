import { Action, ActionPanel, Detail, Icon, Keyboard } from "@raycast/api";
import { MemoType } from "../lib/validation";

export interface PayLinkResultData {
  tag?: string;
  destination: string;
  amount: string;
  asset: string;
  memo?: string;
  memoType?: MemoType;
  memoInheritedFromFederation?: boolean;
  payLink: string | null;
  sep7Uri: string;
}

interface PayLinkDetailProps {
  result: PayLinkResultData;
  onCreateAnother: () => void;
}

export function formatShortAddress(address: string): string {
  if (address.length <= 14) {
    return address;
  }
  return `${address.slice(0, 6)}…${address.slice(-6)}`;
}

export function PayLinkDetail({ result, onCreateAnother }: PayLinkDetailProps) {
  const bothLinks = result.payLink ? `Pay Link: ${result.payLink}\nSEP-7 URI: ${result.sep7Uri}` : result.sep7Uri;

  const markdownSections = ["# Payment Links Ready"];

  if (result.payLink) {
    markdownSections.push("## HTTPS Pay Link", "```text", result.payLink, "```");
  } else {
    markdownSections.push(
      "## HTTPS Pay Link",
      "_No Stellar Tag is registered for this `G...` address on the configured API, so only the SEP-7 URI was generated._",
    );
  }

  markdownSections.push("## SEP-7 URI", "```text", result.sep7Uri, "```");

  if (result.memo && result.memoInheritedFromFederation) {
    markdownSections.push(`> Included default federation memo (\`${result.memoType ?? "text"}\`): \`${result.memo}\``);
  }

  const copySection = (
    <ActionPanel.Section title="Copy">
      {result.payLink && <Action.CopyToClipboard title="Copy Pay Link" content={result.payLink} icon={Icon.Link} />}
      <Action.CopyToClipboard
        title="Copy SEP-7 URI"
        content={result.sep7Uri}
        icon={Icon.Wallet}
        shortcut={result.payLink ? Keyboard.Shortcut.Common.Copy : undefined}
      />
      {result.payLink && (
        <Action.CopyToClipboard
          title="Copy Both Links"
          content={bothLinks}
          icon={Icon.Clipboard}
          shortcut={Keyboard.Shortcut.Common.CopyDeeplink}
        />
      )}
      <Action.CopyToClipboard
        title="Copy Destination Address"
        content={result.destination}
        icon={Icon.Key}
        shortcut={Keyboard.Shortcut.Common.CopyName}
      />
      {result.memo && (
        <Action.CopyToClipboard
          title="Copy Memo"
          content={result.memo}
          icon={Icon.Text}
          shortcut={Keyboard.Shortcut.Common.CopyPath}
        />
      )}
    </ActionPanel.Section>
  );

  return (
    <Detail
      navigationTitle="Pay Links"
      markdown={markdownSections.join("\n\n")}
      metadata={
        <Detail.Metadata>
          {result.tag && <Detail.Metadata.Label title="Stellar Tag" text={result.tag} />}
          <Detail.Metadata.Label title="Destination" text={result.destination} />
          <Detail.Metadata.Label title="Amount" text={result.amount} />
          <Detail.Metadata.Label title="Asset" text={result.asset} />
          <Detail.Metadata.Separator />
          <Detail.Metadata.Label title="Memo" text={result.memo || "None"} />
          <Detail.Metadata.Label title="Memo Type" text={result.memo ? result.memoType || "text" : "None"} />
          <Detail.Metadata.Label title="Network" text="Stellar Testnet" />
        </Detail.Metadata>
      }
      actions={
        <ActionPanel>
          {copySection}
          <ActionPanel.Section title="Actions">
            {result.payLink && (
              <Action.OpenInBrowser
                title="Open Pay Link in Browser"
                url={result.payLink}
                shortcut={Keyboard.Shortcut.Common.Open}
              />
            )}
            <Action.OpenInBrowser
              title="Open in Stellar Wallet"
              url={result.sep7Uri}
              icon={Icon.Wallet}
              shortcut={Keyboard.Shortcut.Common.OpenWith}
            />
            <Action
              title="Create Another Pay Link"
              icon={Icon.Plus}
              onAction={onCreateAnother}
              shortcut={Keyboard.Shortcut.Common.New}
            />
          </ActionPanel.Section>
        </ActionPanel>
      }
    />
  );
}
