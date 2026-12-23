import {
  Action,
  ActionPanel,
  Color,
  Detail,
  Icon,
  Keyboard,
  List,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import { useCallback, useEffect, useState } from "react";
import { formatShortAddress } from "./components/PayLinkDetail";
import { CreatePayLinkForm } from "./create-pay-link";
import { fetchStellarToml, resolveInput, StellarTagsApiError, StellarTomlInfo, UnifiedLookupResult } from "./lib/api";
import { getExtensionPreferences } from "./lib/preferences";
import {
  clearRecentLookups,
  loadRecentLookups,
  removeRecentLookup,
  saveRecentLookup,
  StoredLookupItem,
} from "./lib/storage";

function TomlDetailView({ info }: { info: StellarTomlInfo }) {
  const lines = [
    "# Stellar Federation Discovery (`stellar.toml`)",
    "",
    `- **URL**: \`${info.tomlUrl}\``,
    `- **FEDERATION_SERVER**: \`${info.federationServer}\``,
  ];
  if (info.networkPassphrase) {
    lines.push(`- **NETWORK_PASSPHRASE**: \`${info.networkPassphrase}\``);
  }
  if (info.horizonUrl) {
    lines.push(`- **HORIZON_URL**: \`${info.horizonUrl}\``);
  }

  return (
    <Detail
      navigationTitle="Federation Server"
      markdown={lines.join("\n")}
      metadata={
        <Detail.Metadata>
          <Detail.Metadata.Label title="FEDERATION_SERVER" text={info.federationServer} />
          <Detail.Metadata.Label title="Discovery URL" text={info.tomlUrl} />
          {info.networkPassphrase && <Detail.Metadata.Label title="Network Passphrase" text={info.networkPassphrase} />}
        </Detail.Metadata>
      }
      actions={
        <ActionPanel>
          <Action.CopyToClipboard title="Copy Federation Server URL" content={info.federationServer} />
          <Action.OpenInBrowser title="Open Stellar TOML in Browser" url={info.tomlUrl} />
        </ActionPanel>
      }
    />
  );
}

function ResolutionDetail({ item }: { item: UnifiedLookupResult }) {
  const displayTag = item.tag || item.stellarAddress;
  const markdown = [
    `# ${displayTag}`,
    "",
    "### Stellar Account ID",
    "```text",
    item.accountId,
    "```",
    ...(item.memo
      ? ["### Memo", "```text", item.memo, "```", `**Memo Type**: \`${item.memoType ?? "text"}\``]
      : ["_No memo attached to this tag._"]),
  ].join("\n");

  return (
    <List.Item.Detail
      markdown={markdown}
      metadata={
        <List.Item.Detail.Metadata>
          <List.Item.Detail.Metadata.Label title="Stellar Tag" text={displayTag} />
          <List.Item.Detail.Metadata.Label title="Account ID" text={item.accountId} />
          <List.Item.Detail.Metadata.Separator />
          <List.Item.Detail.Metadata.Label title="Memo" text={item.memo || "None"} />
          <List.Item.Detail.Metadata.Label title="Memo Type" text={item.memo ? item.memoType || "text" : "None"} />
          <List.Item.Detail.Metadata.Label
            title="Lookup Type"
            text={item.kind === "address" ? "Reverse Lookup" : "SEP-0002 Federation"}
          />
          <List.Item.Detail.Metadata.Label title="Network" text="Stellar Testnet" />
        </List.Item.Detail.Metadata>
      }
    />
  );
}

export default function Command() {
  const { push } = useNavigation();
  const [searchText, setSearchText] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<UnifiedLookupResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [recentLookups, setRecentLookups] = useState<StoredLookupItem[]>([]);
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    loadRecentLookups()
      .then(setRecentLookups)
      .catch(() => setRecentLookups([]));
  }, []);

  const handleInspectToml = useCallback(async () => {
    const prefs = getExtensionPreferences();
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: "Fetching stellar.toml…",
    });
    try {
      const info = await fetchStellarToml({ apiBaseUrl: prefs.apiBaseUrl });
      toast.hide();
      push(<TomlDetailView info={info} />);
    } catch (error) {
      toast.style = Toast.Style.Failure;
      toast.title = "Failed to Fetch stellar.toml";
      toast.message = error instanceof Error ? error.message : String(error);
    }
  }, [push]);

  useEffect(() => {
    const trimmed = searchText.trim();
    if (!trimmed) {
      setResult(null);
      setErrorMessage(null);
      setNotFound(false);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const prefs = getExtensionPreferences();
      setIsLoading(true);
      setErrorMessage(null);
      setNotFound(false);

      try {
        const resolved = await resolveInput(trimmed, {
          apiBaseUrl: prefs.apiBaseUrl,
          defaultDomain: prefs.defaultDomain,
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          return;
        }
        setResult(resolved);
        const updatedRecent = await saveRecentLookup(resolved);
        setRecentLookups(updatedRecent);
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        setResult(null);
        if (error instanceof StellarTagsApiError && error.code === "NOT_FOUND") {
          setNotFound(true);
          setErrorMessage(error.message);
        } else {
          setNotFound(false);
          setErrorMessage(error instanceof Error ? error.message : String(error));
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchText, refreshNonce]);

  const renderItemActions = (item: UnifiedLookupResult, isRecentItem: boolean) => {
    const primaryTag = item.tag || item.stellarAddress;
    const identity = item.tag || item.accountId;
    const jsonPayload = JSON.stringify(
      {
        stellar_address: item.stellarAddress,
        account_id: item.accountId,
        ...(item.memo ? { memo_type: item.memoType || "text", memo: item.memo } : {}),
      },
      null,
      2,
    );

    return (
      <ActionPanel>
        <ActionPanel.Section title="Copy">
          <Action.CopyToClipboard title="Copy Address" content={item.accountId} icon={Icon.Key} />
          {item.memo && (
            <Action.CopyToClipboard
              title="Copy Memo"
              content={item.memo}
              icon={Icon.Text}
              shortcut={Keyboard.Shortcut.Common.Copy}
            />
          )}
          <Action.CopyToClipboard
            title="Copy Stellar Tag"
            content={primaryTag}
            icon={Icon.Tag}
            shortcut={Keyboard.Shortcut.Common.CopyName}
          />
          <Action.CopyToClipboard
            title="Copy Resolution JSON"
            content={jsonPayload}
            icon={Icon.Code}
            shortcut={Keyboard.Shortcut.Common.CopyPath}
          />
        </ActionPanel.Section>
        <ActionPanel.Section title="Pay and Inspect">
          <Action.Push
            title="Create Pay Link"
            icon={Icon.Link}
            target={<CreatePayLinkForm initialTag={primaryTag} />}
            shortcut={Keyboard.Shortcut.Common.New}
          />
          <Action.OpenInBrowser
            title="Open in Stellar Expert"
            url={`https://stellar.expert/explorer/testnet/account/${item.accountId}`}
            shortcut={Keyboard.Shortcut.Common.Open}
          />
          <Action
            title="Inspect Federation Server"
            icon={Icon.Document}
            onAction={handleInspectToml}
            shortcut={Keyboard.Shortcut.Common.Refresh}
          />
        </ActionPanel.Section>
        {isRecentItem && (
          <ActionPanel.Section title="History">
            <Action
              title="Remove from Recent Lookups"
              icon={Icon.Trash}
              style={Action.Style.Destructive}
              shortcut={Keyboard.Shortcut.Common.Remove}
              onAction={async () => {
                const updated = await removeRecentLookup(identity);
                setRecentLookups(updated);
              }}
            />
            <Action
              title="Clear Recent Lookups"
              icon={Icon.Trash}
              style={Action.Style.Destructive}
              shortcut={Keyboard.Shortcut.Common.RemoveAll}
              onAction={async () => {
                await clearRecentLookups();
                setRecentLookups([]);
              }}
            />
          </ActionPanel.Section>
        )}
      </ActionPanel>
    );
  };

  const trimmedQuery = searchText.trim();
  const showingRecent = !trimmedQuery && recentLookups.length > 0;
  const showingResult = Boolean(trimmedQuery && result);

  return (
    <List
      isLoading={isLoading}
      isShowingDetail={showingResult || showingRecent}
      searchText={searchText}
      onSearchTextChange={setSearchText}
      searchBarPlaceholder="Search Stellar Tag (alice*domain) or G… address"
      throttle
    >
      {showingResult && result && (
        <List.Section title="Resolved Stellar Tag">
          <List.Item
            id={`result-${result.accountId}`}
            title={result.tag || result.stellarAddress}
            icon={{ source: Icon.CheckCircle, tintColor: Color.Green }}
            accessories={[
              { text: formatShortAddress(result.accountId) },
              ...(result.memo ? [{ tag: { value: "Memo", color: Color.Blue } }] : []),
            ]}
            detail={<ResolutionDetail item={result} />}
            actions={renderItemActions(result, false)}
          />
        </List.Section>
      )}

      {showingRecent && (
        <List.Section title="Recent Lookups" subtitle={`${recentLookups.length}`}>
          {recentLookups.map((item) => (
            <List.Item
              key={`${item.tag || item.accountId}-${item.lookedUpAt}`}
              title={item.tag || item.stellarAddress}
              icon={Icon.Clock}
              accessories={[
                { text: formatShortAddress(item.accountId) },
                ...(item.memo ? [{ tag: { value: "Memo", color: Color.Blue } }] : []),
              ]}
              detail={<ResolutionDetail item={item} />}
              actions={renderItemActions(item, true)}
            />
          ))}
        </List.Section>
      )}

      {!showingResult && !showingRecent && (
        <List.EmptyView
          icon={
            isLoading
              ? Icon.CircleProgress
              : notFound
                ? Icon.QuestionMarkCircle
                : errorMessage
                  ? Icon.ExclamationMark
                  : Icon.MagnifyingGlass
          }
          title={
            !trimmedQuery
              ? "Resolve a Stellar Tag"
              : isLoading
                ? "Resolving…"
                : notFound
                  ? "Stellar Tag Not Found"
                  : errorMessage
                    ? "Lookup Error"
                    : "Enter a Stellar Tag"
          }
          description={
            !trimmedQuery
              ? "Enter a Stellar Tag (such as account2 or account2*stellar-tags.onrender.com) or a 56-character G… address."
              : isLoading
                ? `Looking up ${trimmedQuery} via public Stellar Tags API…`
                : errorMessage || "No matching tag or address was found."
          }
          actions={
            <ActionPanel>
              {trimmedQuery && (
                <Action
                  title="Retry Lookup"
                  icon={Icon.ArrowClockwise}
                  onAction={() => setRefreshNonce((n) => n + 1)}
                  shortcut={Keyboard.Shortcut.Common.Refresh}
                />
              )}
              <Action title="Inspect Federation Server" icon={Icon.Document} onAction={handleInspectToml} />
              <Action.Push
                title="Create Pay Link"
                icon={Icon.Link}
                target={<CreatePayLinkForm initialTag={trimmedQuery} />}
                shortcut={Keyboard.Shortcut.Common.New}
              />
            </ActionPanel>
          }
        />
      )}
    </List>
  );
}
