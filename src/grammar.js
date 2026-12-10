/** Small helpers so presenter text agrees in number with the items it names. */

/** "A", "A and B", "A, B and C". */
export function joinNames(items) {
  const names = (items || []).map((item) => String(item)).filter(Boolean);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Picks the singular or plural form of a verb from the item count. */
export const agree = (count, singular, plural) => (count === 1 ? singular : plural);
