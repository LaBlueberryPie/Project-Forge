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
