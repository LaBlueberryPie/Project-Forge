import {
  BUILD_FIELD_NAME,
  EVIDENCE_FIELD_NAME,
  LINK_TYPE_NAME,
  RESULT_FIELD_NAME,
  parseEvidenceKeys,
  sameName,
} from './model.js';

export function uniqueField(catalog, name) {
  const matches = (catalog || []).filter((field) => field && field.name === name);
  if (matches.length === 1) {
    return { ok: true, id: matches[0].id, name };
  }
  if (matches.length === 0) return { ok: false, reason: 'missing', name };
  return { ok: false, reason: 'ambiguous', name, count: matches.length };
}

export function resolveFields(catalog) {
  return {
    build: uniqueField(catalog, BUILD_FIELD_NAME),
    result: uniqueField(catalog, RESULT_FIELD_NAME),
    evidence: uniqueField(catalog, EVIDENCE_FIELD_NAME),
  };
}

/** Text fields are strings. Select fields are `{ value }`. Anything else is unreadable. */
export function readField(fields, fieldId) {
  if (!fieldId || !fields) return null;
  const value = fields[fieldId];
  if (value == null) return null;
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'object') {
    if (typeof value.value === 'string') return value.value;
    if (typeof value.name === 'string') return value.name;
  }
  return null;
}

/**
 * RR Evidence Keys is a paragraph field. Jira's v3 API returns it as an
 * Atlassian Document Format doc, not a string, so collect its text nodes.
 * Plain strings (v2 or a plain-text renderer) still work.
 */
export function readTextField(fields, fieldId) {
  if (!fieldId || !fields) return null;
  const value = fields[fieldId];
  if (value && typeof value === 'object' && value.type === 'doc') return adfText(value);
  return readField(fields, fieldId);
}

function adfText(node) {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text') return typeof node.text === 'string' ? node.text : '';
  if (node.type === 'hardBreak') return '\n';
  const children = Array.isArray(node.content) ? node.content.map(adfText) : [];
  const blocky = ['doc', 'bulletList', 'orderedList', 'listItem'].includes(node.type);
  return children.join(blocky ? '\n' : '');
}

export function isEvidenceLink(type) {
  return Boolean(type) && sameName(type.name, LINK_TYPE_NAME);
}

function remember(index, item) {
  if (item.id) index.byId.set(String(item.id), item);
  if (item.key) index.byKey.set(item.key.toUpperCase(), item);
}

function findExisting(index, item) {
  if (item.id && index.byId.has(String(item.id))) return index.byId.get(String(item.id));
  if (item.key && index.byKey.has(item.key.toUpperCase())) return index.byKey.get(item.key.toUpperCase());
  return null;
}

/**
 * Evidence is the other end of a Release evidence link, plus any key listed in
 * RR Evidence Keys. Jira omits links to issues the current user cannot see, so
 * the field is what stops a hidden report looking like "no report".
 */
export function planEvidence({ issueId, links, evidenceText, extraRefs = [] }) {
  const parsed = parseEvidenceKeys(evidenceText);
  const items = [];
  const index = { byId: new Map(), byKey: new Map() };

  const add = (item) => {
    const existing = findExisting(index, item);
    if (existing) {
      existing.id = existing.id || item.id;
      existing.key = existing.key || item.key;
      existing.unresolved = existing.unresolved && item.unresolved;
      existing.via = existing.via || item.via || null;
      remember(index, existing);
      return;
    }
    const copy = {
      id: item.id ? String(item.id) : null,
      key: item.key || null,
      unresolved: Boolean(item.unresolved),
      via: item.via || null,
    };
    items.push(copy);
    remember(index, copy);
  };

  for (const link of links || []) {
    if (!isEvidenceLink(link?.type)) continue;
    const sides = [link.inwardIssue, link.outwardIssue].filter(Boolean);
    const other = sides.find((side) => String(side.id) !== String(issueId));
    if (other) {
      add({
        id: other.id ? String(other.id) : null,
        key: other.key || null,
        unresolved: false,
      });
      continue;
    }
    const onlyOurselves = sides.length > 0 && sides.every((side) => String(side.id) === String(issueId));
    if (sides.length === 0 || onlyOurselves) add({ id: null, key: null, unresolved: true });
  }

  // Links the viewer's own link list leaves out: found in the change history or
  // by the app. Added after the visible links, so a link the viewer can see keeps its own record.
  for (const ref of extraRefs || []) {
    if (ref?.key) add({ id: null, key: ref.key, unresolved: false, via: ref.via || null });
  }

  if (parsed.ok) {
    for (const key of parsed.keys) add({ id: null, key, unresolved: false, via: 'RR Evidence Keys' });
  }

  return {
    items,
    parseOk: parsed.ok,
    invalid: parsed.invalid,
    keys: parsed.keys,
  };
}

export function reportFromFetch(ref, status, body) {
  if (ref.unresolved || status === 401 || status === 403 || status === 404) {
    return {
      id: ref.id || body?.id || null,
      key: ref.key || body?.key || null,
      summary: null,
      accessible: false,
      unresolved: Boolean(ref.unresolved),
      via: ref.via || null,
      buildRaw: null,
      resultRaw: null,
      updated: null,
      httpStatus: status || null,
    };
  }
  if (status !== 200 || !body) {
    return {
      id: ref.id,
      key: ref.key,
      summary: null,
      accessible: false,
      unresolved: false,
      via: ref.via || null,
      buildRaw: null,
      resultRaw: null,
      updated: null,
      httpStatus: status || null,
    };
  }
  return {
    id: body.id ? String(body.id) : ref.id,
    key: body.key || ref.key,
    summary: body.fields?.summary || '',
    accessible: true,
    unresolved: false,
    buildRaw: null,
    resultRaw: null,
    updated: body.fields?.updated || '',
    httpStatus: 200,
    fields: body.fields || {},
  };
}

export function applyReportFields(report, fieldIndex) {
  if (!report.accessible) return report;
  return {
    ...report,
    buildRaw: readField(report.fields, fieldIndex.build?.id),
    resultRaw: readField(report.fields, fieldIndex.result?.id),
  };
}
