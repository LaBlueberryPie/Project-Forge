import { HEADLINES, ROLLUP_LIMIT } from './model.js';

/** Group release rows by fix version. A version is settled only when every row is sealed and still verified. */
export function groupRollup(rows) {
  const groups = new Map();
  for (const row of rows) {
    const versions = row.fixVersions?.length ? row.fixVersions : ['No fix version'];
    for (const version of versions) {
      if (!groups.has(version)) groups.set(version, []);
      groups.get(version).push(row);
    }
  }
  return [...groups.entries()].map(([version, items]) => ({
    version,
    settled: items.length > 0 && items.every((item) => (
      item.headline === HEADLINES.verified && item.receiptState === 'intact'
    )),
    rows: items,
  }));
}

export function rollupLimit() {
  return ROLLUP_LIMIT;
}

/** Runs `work` over `items`, at most `limit` at once, and returns the results in the original order. */
export async function mapLimit(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

/** The first two sentences of a longer explanation, for a one-line row. */
export function shortReason(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  const sentences = value.match(/[^.!?]+[.!?]+(?:\s|$)/g) || [value];
  return sentences.slice(0, 2).join('').trim();
}
