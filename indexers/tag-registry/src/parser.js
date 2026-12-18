export function scvValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' ||
      typeof value === 'boolean') return value;
  if (typeof value === 'object') {
    for (const key of [
      'symbol', 'string', 'address', 'bytes', 'contract', 'u32', 'u64',
      'i32', 'i64', 'u128', 'i128',
    ]) {
      if (Object.hasOwn(value, key)) {
        if (typeof value[key] === 'object' &&
            Object.hasOwn(value[key], 'hi') &&
            Object.hasOwn(value[key], 'lo')) {
          return value[key].lo;
        }
        return value[key];
      }
    }
  }
  return null;
}

function topicText(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    return scvValue(value)?.toString() || '';
  }
  return String(value);
}

export function normalizeEvent(event) {
  const topics = Array.isArray(event.topic)
    ? event.topic
    : Array.isArray(event.topics) ? event.topics : [];
  const data = event.value ?? event.data;

  const normalizedTopics = topics.map(topicText);
  const type =
    normalizedTopics.find((topic) =>
      ['register', 'transfer', 'renew', 'release'].includes(topic.toLowerCase()),
    )?.toLowerCase() ||
    normalizedTopics.find((topic) => /^tag/i.test(topic))?.toLowerCase();

  if (!type) return null;

  const dataObject = data && typeof data === 'object'
    ? Object.fromEntries(
        Object.entries(data).map(([key, value]) => [key, scvValue(value)]),
      )
    : {};

  const tagName =
    dataObject.name ??
    dataObject.tag ??
    scvValue(data?.name) ??
    scvValue(data?.tag) ??
    normalizedTopics.find((topic) => topic.includes('*'));
  const owner =
    dataObject.owner ??
    dataObject.to ??
    scvValue(data?.owner) ??
    scvValue(data?.to);
  const previousOwner =
    dataObject.previous_owner ??
    dataObject.from ??
    scvValue(data?.previous_owner) ??
    scvValue(data?.from);
  const expiresAt =
    dataObject.expires_at ??
    dataObject.expiry ??
    scvValue(data?.expires_at) ??
    scvValue(data?.expiry);

  const ledgerSequence =
    Number(event.ledger ?? event.ledgerSequence ?? event.ledger_sequence ?? 0);
  const transactionIndex =
    Number(event.txIndex ?? event.transactionIndex ?? event.tx_index ?? 0);
  const eventIndex =
    Number(event.eventIndex ?? event.event_index ?? 0);
  const eventId =
    event.id ||
    `${ledgerSequence}:${transactionIndex}:${eventIndex}`;

  return {
    eventId,
    ledgerSequence,
    transactionIndex,
    eventIndex,
    eventType: type,
    tagName: tagName ? String(tagName) : null,
    owner: owner ? String(owner) : null,
    previousOwner: previousOwner ? String(previousOwner) : null,
    expiresAt: expiresAt === null ? null : Number(expiresAt),
    payload: JSON.stringify({
      topics: normalizedTopics,
      data: dataObject,
    }),
  };
}
