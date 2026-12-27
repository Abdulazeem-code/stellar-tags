import { LocalStorage } from "@raycast/api";
import { UnifiedLookupResult } from "./api";

const RECENT_LOOKUPS_KEY = "stellar_tags_recent_lookups_v1";
const MAX_RECENT_LOOKUPS = 10;

export interface StoredLookupItem extends UnifiedLookupResult {
  lookedUpAt: string;
}

export async function loadRecentLookups(): Promise<StoredLookupItem[]> {
  const raw = await LocalStorage.getItem<string>(RECENT_LOOKUPS_KEY);
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (item): item is StoredLookupItem =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.accountId === "string" &&
        typeof item.stellarAddress === "string",
    );
  } catch {
    return [];
  }
}

export async function saveRecentLookup(result: UnifiedLookupResult): Promise<StoredLookupItem[]> {
  const existing = await loadRecentLookups();
  const entry: StoredLookupItem = {
    ...result,
    lookedUpAt: new Date().toISOString(),
  };

  const identity = (result.tag || result.accountId).toLowerCase();
  const filtered = existing.filter((item) => (item.tag || item.accountId).toLowerCase() !== identity);
  const updated = [entry, ...filtered].slice(0, MAX_RECENT_LOOKUPS);
  await LocalStorage.setItem(RECENT_LOOKUPS_KEY, JSON.stringify(updated));
  return updated;
}

export async function removeRecentLookup(identity: string): Promise<StoredLookupItem[]> {
  const existing = await loadRecentLookups();
  const target = identity.toLowerCase();
  const updated = existing.filter((item) => (item.tag || item.accountId).toLowerCase() !== target);
  await LocalStorage.setItem(RECENT_LOOKUPS_KEY, JSON.stringify(updated));
  return updated;
}

export async function clearRecentLookups(): Promise<void> {
  await LocalStorage.removeItem(RECENT_LOOKUPS_KEY);
}
