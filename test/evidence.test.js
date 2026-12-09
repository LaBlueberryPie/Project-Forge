import assert from 'node:assert/strict';
import test from 'node:test';
import { HEADLINES, parseEvidenceKeys } from '../src/model.js';
import { planFromIssue, releaseInput, reportsFromResponses } from '../src/assemble.js';
import { planEvidence, readField, readTextField, resolveFields } from '../src/evidence.js';
import { present } from '../src/present.js';
import { fieldsOk } from './helpers.js';

const catalog = [
  { id: 'customfield_10050', name: 'RR Build ID' },
  { id: 'customfield_10051', name: 'RR Test Result' },
  { id: 'customfield_10052', name: 'RR Evidence Keys' },
  { id: 'summary', name: 'Summary' },
];

function releaseIssue(overrides = {}) {
  return {
    id: '100',
    key: 'RCPT-1',
    fields: {
      summary: 'Release checkout service',
      issuetype: { name: 'Release' },
      labels: ['rr-release'],
      customfield_10050: 'a91f',
      customfield_10052: null,
      issuelinks: [],
      fixVersions: [{ name: 'checkout-1.4.0' }],
      ...overrides,
    },
  };
}

test('resolveFields refuses a duplicated name', () => {
  const resolved = resolveFields([...catalog, { id: 'customfield_10099', name: 'RR Build ID' }]);
  assert.equal(resolved.build.ok, false);
  assert.equal(resolved.build.reason, 'ambiguous');
  assert.equal(resolved.result.ok, true);
});

test('readField accepts text and select values and rejects unknown shapes', () => {
  assert.equal(readField({ customfield_10051: { value: 'Passed', id: '1' } }, 'customfield_10051'), 'Passed');
  assert.equal(readField({ customfield_10050: ' a91f ' }, 'customfield_10050'), ' a91f ');
  assert.equal(readField({ customfield_10050: { type: 'doc' } }, 'customfield_10050'), null);
});

test('RR Evidence Keys is read from the ADF doc Jira v3 returns for a paragraph field', () => {
  const doc = {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'RCPT-9' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'RCPT-4,' }, { type: 'hardBreak' }, { type: 'text', text: 'RCPT-5' }] },
    ],
  };
  const text = readTextField({ customfield_10052: doc }, 'customfield_10052');
  assert.deepEqual(parseEvidenceKeys(text), { ok: true, keys: ['RCPT-9', 'RCPT-4', 'RCPT-5'], invalid: [] });
  assert.equal(readTextField({ customfield_10052: 'RCPT-9' }, 'customfield_10052'), 'RCPT-9');
  assert.equal(readTextField({ customfield_10052: null }, 'customfield_10052'), null);
  const planned = planFromIssue({
    id: '100',
    fields: { issuelinks: [], customfield_10052: doc },
  }, fieldsOk);
  assert.deepEqual(planned.items.map((item) => item.key), ['RCPT-9', 'RCPT-4', 'RCPT-5']);
});

test('parseEvidenceKeys rejects anything that is not an issue key', () => {
  assert.deepEqual(parseEvidenceKeys(''), { ok: true, keys: [], invalid: [] });
  assert.deepEqual(parseEvidenceKeys('rcpt-9, RCPT-4'), { ok: true, keys: ['RCPT-9', 'RCPT-4'], invalid: [] });
  assert.equal(parseEvidenceKeys('RCPT-9 build-a91f').ok, false);
});

test('case 1 is read from Jira-shaped fields and links, not from a hardcoded verdict', () => {
  const issue = releaseIssue({
    issuelinks: [{
      type: { name: 'Release evidence' },
      inwardIssue: { id: '100', key: 'RCPT-1' },
      outwardIssue: { id: '200', key: 'RCPT-4' },
    }, {
      type: { name: 'Blocks' },
      outwardIssue: { id: '999', key: 'RCPT-99' },
    }],
  });
  const fieldIndex = resolveFields(catalog);
  const planned = planFromIssue(issue, fieldIndex);
  assert.equal(planned.items.length, 1);
  assert.equal(planned.items[0].key, 'RCPT-4');
  const reports = reportsFromResponses(planned.items, [{
    status: 200,
    body: {
      id: '200',
      key: 'RCPT-4',
      fields: {
        summary: 'Test report for checkout service build 7b42',
        customfield_10050: '7b42',
        customfield_10051: { value: 'Passed' },
        updated: '2026-12-09T12:00:00.000+0000',
      },
    },
  }], fieldIndex);
  const presented = present(releaseInput({
    issue,
    fieldIndex,
    reports,
  }));
  assert.equal(presented.headline, HEADLINES.differentBuild);
  assert.match(presented.reports[0].comparison, /7b42/);
});

test('case 2 is the same path when the report build matches', () => {
  const issue = releaseIssue({
    issuelinks: [{
      type: { name: 'release evidence' },
      outwardIssue: { id: '201', key: 'RCPT-5' },
    }],
  });
  const fieldIndex = resolveFields(catalog);
  const planned = planFromIssue(issue, fieldIndex);
  const reports = reportsFromResponses(planned.items, [{
    status: 200,
    body: {
      id: '201',
      key: 'RCPT-5',
      fields: {
        summary: 'Test report for checkout service build a91f',
        customfield_10050: 'a91f',
        customfield_10051: { value: 'Passed' },
        updated: '2026-12-09T12:00:00.000+0000',
      },
    },
  }], fieldIndex);
  const presented = present(releaseInput({ issue, fieldIndex, reports }));
  assert.equal(presented.headline, HEADLINES.verified);
});

test('case 3: a key in RR Evidence Keys that Jira will not return is not a pass', () => {
  const issue = releaseIssue({
    key: 'RCPT-8',
    id: '300',
    summary: 'Release billing service',
    customfield_10052: 'RCPT-9',
    issuelinks: [],
  });
  const fieldIndex = resolveFields(catalog);
  const planned = planFromIssue(issue, fieldIndex);
  assert.deepEqual(planned.items.map((item) => item.key), ['RCPT-9']);
  const reports = reportsFromResponses(planned.items, [{ status: 404, body: null }], fieldIndex);
  const presented = present(releaseInput({ issue, fieldIndex, reports }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.notEqual(presented.tone, 'success');
  assert.equal(presented.reports[0].key, 'RCPT-9');
});

test('a link whose other end was omitted is unresolved', () => {
  const planned = planEvidence({
    issueId: '100',
    evidenceText: '',
    links: [{
      type: { name: 'Release evidence' },
      inwardIssue: { id: '100', key: 'RCPT-1' },
    }],
  });
  assert.equal(planned.items.length, 1);
  assert.equal(planned.items[0].unresolved, true);
});

test('the same report is not counted twice when it is linked and listed', () => {
  const planned = planEvidence({
    issueId: '100',
    evidenceText: 'RCPT-4',
    links: [{
      type: { name: 'Release evidence' },
      outwardIssue: { id: '200', key: 'RCPT-4' },
    }],
  });
  assert.equal(planned.items.length, 1);
  assert.equal(planned.items[0].id, '200');
  assert.equal(planned.items[0].key, 'RCPT-4');
});

test('a task with no release label is not a release', () => {
  const issue = releaseIssue({ issuetype: { name: 'Task' }, labels: ['rr-report'] });
  const input = releaseInput({ issue, fieldIndex: fieldsOk, reports: [] });
  assert.equal(input.isRelease, false);
  assert.equal(present(input).headline, HEADLINES.notRelease);
});
