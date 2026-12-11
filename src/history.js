import { LINK_TYPE_NAME } from './model.js';

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/i;
const PREFIX = /^this\s+(?:work item|issue)\s+/i;

/**
 * Jira leaves links to work the viewer cannot browse out of `issuelinks`, but it
 * still writes them into the release's change history. The wording is the link
 * type's own phrase ("evidences", "is evidenced by"), so those two phrases tell
 * a Release evidence link from any other link type.
 */
export function evidencePhrases(linkTypes) {
  const type = (linkTypes || []).find((item) => String(item?.name || '').trim().toLowerCase() === LINK_TYPE_NAME.toLowerCase());
  if (!type) return null;
  return [type.inward, type.outward].filter(Boolean).map((phrase) => String(phrase).trim().toLowerCase());
}

/** "This work item evidences RCPH-2" -> { phrase: "evidences", key: "RCPH-2" } */
export function parseLinkText(text) {
  const value = String(text || '').trim();
  if (!PREFIX.test(value)) return null;
  const rest = value.replace(PREFIX, '');
  const at = rest.lastIndexOf(' ');
  if (at < 1) return null;
  const key = rest.slice(at + 1).trim();
  if (!KEY.test(key)) return null;
  return { phrase: rest.slice(0, at).trim().toLowerCase(), key: key.toUpperCase() };
}

/**
 * Replay the "Link" entries of a change history, oldest first. An added link has
 * only a `to`; a removed link has only a `from`. With no phrase list (link types
 * could not be read) every link counts, which can only make the verdict stricter.
 */
export function evidenceKeysFromHistory(histories, phrases) {
  const ordered = [...(histories || [])].sort((a, b) => {
    const left = String(a.created || '');
    const right = String(b.created || '');
    if (left !== right) return left < right ? -1 : 1;
    return Number(a.id || 0) - Number(b.id || 0);
  });
  const live = new Map();
  const counts = (parsed) => !phrases || phrases.includes(parsed.phrase);
  for (const entry of ordered) {
    for (const item of entry.items || []) {
      if (item.field !== 'Link') continue;
      // Own property only: every object inherits a toString function, which would
      // make an entry without the field look like an added link with no text.
      const toText = Object.hasOwn(item, 'toString') ? item.toString : null;
      const removed = !toText && !item.to;
      const parsed = parseLinkText(removed ? item.fromString : toText);
      if (!parsed || !counts(parsed)) continue;
      const id = `${parsed.phrase}|${parsed.key}`;
      if (removed) live.delete(id);
      else live.set(id, parsed.key);
    }
  }
  return [...new Set(live.values())];
}
