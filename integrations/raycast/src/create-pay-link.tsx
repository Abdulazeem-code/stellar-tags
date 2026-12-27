import { Action, ActionPanel, Clipboard, Form, Icon, Keyboard, showToast, Toast, useNavigation } from "@raycast/api";
import { useState } from "react";
import { PayLinkDetail, PayLinkResultData } from "./components/PayLinkDetail";
import { lookupAddress, resolveTag, StellarTagsApiError } from "./lib/api";
import { buildPayLinks } from "./lib/links";
import { getExtensionPreferences } from "./lib/preferences";
import {
  isValidStellarPublicKey,
  MemoType,
  normalizeAsset,
  normalizeStellarTag,
  validateAmount,
  validateMemo,
} from "./lib/validation";

interface FormValues {
  tag: string;
  amount: string;
  asset: string;
  memo: string;
  memoType: MemoType;
}

type CopyMode = "payLink" | "sep7" | "both";

export interface CreatePayLinkFormProps {
  initialTag?: string;
}

export function CreatePayLinkForm({ initialTag = "" }: CreatePayLinkFormProps) {
  const { push, pop } = useNavigation();
  const [isLoading, setIsLoading] = useState(false);

  const [tagError, setTagError] = useState<string | undefined>();
  const [amountError, setAmountError] = useState<string | undefined>();
  const [assetError, setAssetError] = useState<string | undefined>();
  const [memoError, setMemoError] = useState<string | undefined>();

  async function handleSubmit(values: FormValues, copyMode: CopyMode) {
    const rawTag = values.tag.trim();
    const rawAmount = values.amount.trim();
    const rawAsset = values.asset.trim() || "XLM";
    const rawMemo = values.memo.trim();
    const selectedMemoType = values.memoType || "text";

    const prefs = getExtensionPreferences();

    let valid = true;
    const upperTag = rawTag.toUpperCase();
    const isAddressInput = /^G[A-Z0-9]{55}$/.test(upperTag);

    if (!rawTag) {
      setTagError("Enter a Stellar Tag or G… public key.");
      valid = false;
    } else if (isAddressInput) {
      if (!isValidStellarPublicKey(upperTag)) {
        setTagError("Invalid Stellar public key checksum.");
        valid = false;
      } else {
        setTagError(undefined);
      }
    } else {
      try {
        normalizeStellarTag(rawTag, prefs.defaultDomain);
        setTagError(undefined);
      } catch (error) {
        setTagError(error instanceof Error ? error.message : "Invalid Stellar Tag.");
        valid = false;
      }
    }

    let validatedAmount = "";
    try {
      validatedAmount = validateAmount(rawAmount);
      setAmountError(undefined);
    } catch (error) {
      setAmountError(error instanceof Error ? error.message : "Invalid amount.");
      valid = false;
    }

    let normalizedAsset = "XLM";
    try {
      normalizedAsset = normalizeAsset(rawAsset);
      setAssetError(undefined);
    } catch (error) {
      setAssetError(error instanceof Error ? error.message : "Invalid asset.");
      valid = false;
    }

    let validatedMemo: { memo?: string; memoType?: MemoType } = {};
    try {
      validatedMemo = validateMemo(rawMemo, selectedMemoType);
      setMemoError(undefined);
    } catch (error) {
      setMemoError(error instanceof Error ? error.message : "Invalid memo.");
      valid = false;
    }

    if (!valid) {
      return;
    }

    setIsLoading(true);
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: "Resolving Stellar Tag…",
    });

    try {
      let destination = "";
      let resolvedTag: string | undefined;
      let finalMemo = validatedMemo.memo;
      let finalMemoType = validatedMemo.memoType;
      let memoInheritedFromFederation = false;

      if (isAddressInput) {
        destination = upperTag;
        try {
          const lookup = await lookupAddress(upperTag, { apiBaseUrl: prefs.apiBaseUrl });
          resolvedTag = lookup.username;
        } catch (error) {
          if (!(error instanceof StellarTagsApiError && error.code === "NOT_FOUND")) {
            throw error;
          }
        }
      } else {
        const resolved = await resolveTag(rawTag, {
          apiBaseUrl: prefs.apiBaseUrl,
          defaultDomain: prefs.defaultDomain,
        });
        destination = resolved.accountId;
        resolvedTag = resolved.tag;
        if (!finalMemo && resolved.memo) {
          finalMemo = resolved.memo;
          finalMemoType = resolved.memoType ?? "text";
          memoInheritedFromFederation = true;
        }
      }

      const built = buildPayLinks({
        payPageBaseUrl: prefs.payPageBaseUrl,
        tag: resolvedTag,
        destination,
        amount: validatedAmount,
        asset: normalizedAsset,
        memo: finalMemo,
        memoType: finalMemoType,
      });

      let copiedLabel = "SEP-7 URI";
      let clipboardPayload = built.sep7Uri;

      if (copyMode === "payLink" && built.payLink) {
        clipboardPayload = built.payLink;
        copiedLabel = "Pay link";
      } else if (copyMode === "both" && built.payLink) {
        clipboardPayload = `Pay Link: ${built.payLink}\nSEP-7 URI: ${built.sep7Uri}`;
        copiedLabel = "Pay link and SEP-7 URI";
      }

      await Clipboard.copy(clipboardPayload);

      toast.style = Toast.Style.Success;
      toast.title = `${copiedLabel} copied`;
      toast.message = resolvedTag
        ? `${built.amount} ${built.asset} to ${resolvedTag}`
        : `${built.amount} ${built.asset}`;

      const detailData: PayLinkResultData = {
        tag: resolvedTag,
        destination,
        amount: built.amount,
        asset: built.asset,
        memo: built.memo,
        memoType: built.memoType,
        memoInheritedFromFederation,
        payLink: built.payLink,
        sep7Uri: built.sep7Uri,
      };

      push(<PayLinkDetail result={detailData} onCreateAnother={pop} />);
    } catch (error) {
      toast.style = Toast.Style.Failure;
      toast.title = "Failed to Create Pay Link";
      toast.message = error instanceof Error ? error.message : String(error);
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <Form
      isLoading={isLoading}
      navigationTitle="Create Pay Link"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Create and Copy Pay Link"
            icon={Icon.Link}
            onSubmit={(values: FormValues) => handleSubmit(values, "payLink")}
          />
          <Action.SubmitForm
            title="Create and Copy SEP-7 URI"
            icon={Icon.Wallet}
            onSubmit={(values: FormValues) => handleSubmit(values, "sep7")}
          />
          <Action.SubmitForm
            title="Create and Copy Both Links"
            icon={Icon.Clipboard}
            shortcut={Keyboard.Shortcut.Common.Copy}
            onSubmit={(values: FormValues) => handleSubmit(values, "both")}
          />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="tag"
        title="Stellar Tag"
        placeholder="alice or alice*stellar-tags.onrender.com"
        info="Stellar Tag to resolve via public SEP-0002 federation, or a G… public key."
        defaultValue={initialTag}
        error={tagError}
        onChange={() => tagError && setTagError(undefined)}
      />
      <Form.TextField
        id="amount"
        title="Amount"
        placeholder="25.00"
        info="Positive decimal amount with at most 7 decimal places."
        error={amountError}
        onChange={() => amountError && setAmountError(undefined)}
      />
      <Form.TextField
        id="asset"
        title="Asset"
        placeholder="XLM or CODE:ISSUER"
        info="Use XLM for native Lumens, or CODE:G… for a Stellar issued asset."
        defaultValue="XLM"
        error={assetError}
        onChange={() => assetError && setAssetError(undefined)}
      />
      <Form.Separator />
      <Form.TextField
        id="memo"
        title="Memo"
        placeholder="Optional reference (max 28 bytes for text)"
        info="Optional transaction memo. Overrides any default memo returned by federation."
        error={memoError}
        onChange={() => memoError && setMemoError(undefined)}
      />
      <Form.Dropdown id="memoType" title="Memo Type" defaultValue="text">
        <Form.Dropdown.Item value="text" title="Text (MEMO_TEXT)" />
        <Form.Dropdown.Item value="id" title="ID (MEMO_ID)" />
        <Form.Dropdown.Item value="hash" title="Hash (MEMO_HASH)" />
      </Form.Dropdown>
      <Form.Description title="Network" text="Stellar Testnet (public API, no keys required)" />
    </Form>
  );
}

export default function Command() {
  return <CreatePayLinkForm />;
}
