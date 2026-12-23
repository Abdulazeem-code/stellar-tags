import { getPreferenceValues } from "@raycast/api";
import { DEFAULT_API_BASE_URL } from "./api";
import { DEFAULT_PAY_PAGE_BASE_URL } from "./links";

export interface ExtensionPreferences {
  apiBaseUrl: string;
  payPageBaseUrl: string;
  defaultDomain: string;
}

export function getExtensionPreferences(): ExtensionPreferences {
  const prefs = getPreferenceValues<Partial<ExtensionPreferences>>();
  return {
    apiBaseUrl: prefs.apiBaseUrl?.trim() || DEFAULT_API_BASE_URL,
    payPageBaseUrl: prefs.payPageBaseUrl?.trim() || DEFAULT_PAY_PAGE_BASE_URL,
    defaultDomain: prefs.defaultDomain?.trim() || "",
  };
}
