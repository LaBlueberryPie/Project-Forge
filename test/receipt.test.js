import assert from 'node:assert/strict';
import test from 'node:test';
import { HISTORY_LIMIT } from '../src/model.js';
import { appendHistory, buildFingerprint, compareReceipt } from '../src/receipt.js';

function fingerprint(reports) {
  return buildFingerprint({
    release: { id: '100', key: 'RCPT-1', buildRaw: 'a91f' },
    reports,
    verifier: { accountId: 'acct-1', displayName: 'Ada Lovelace' },
    sealedAt: '2026-12-09T12:05:00.000Z',
  });
}

test('fingerprints sort reports by id and keep the raw field values', () => {
  const sealed = fingerprint([
    { id: '300', key: 'RCPT-9', buildRaw: 'a91f', resultRaw: 'Passed', updated: 't2' },
    { id: '201', key: 'RCPT-5', buildRaw: ' A91F ', resultRaw: ' Passed ', updated: 't1' },
  ]);
  assert.deepEqual(sealed.reports.map((item) => item.id), ['201', '300']);
  assert.equal(sealed.reports[0].buildId, 'a91f');
  assert.equal(sealed.reports[0].buildRaw, 'A91F');
  assert.equal(sealed.reports[0].result, 'passed');
  assert.equal(sealed.buildFieldName, 'RR Build ID');
  assert.equal(sealed.verifierDisplayName, 'Ada Lovelace');
});

test('an intact comparison ignores report order', () => {
  const sealed = fingerprint([
    { id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: 't1' },
  ]);
  const compared = compareReceipt(sealed, {
    buildRaw: 'a91f',
    reports: [{ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: 't1' }],
  });
  assert.equal(compared.intact, true);
  assert.deepEqual(compared.changes, []);
});

test('changing the release build is listed', () => {
  const sealed = fingerprint([
    { id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: 't1' },
  ]);
  const compared = compareReceipt(sealed, {
    buildRaw: 'b0b0',
    reports: [{ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: 't1' }],
  });
  assert.equal(compared.intact, false);
  assert.match(compared.changes[0].text, /Release RR Build ID changed from a91f to b0b0/);
});

test('history keeps the newest 20 seals', () => {
  let entries = [];
  for (let index = 0; index < HISTORY_LIMIT + 5; index += 1) {
    entries = appendHistory(entries, fingerprint([
      { id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: `t${index}` },
    ]));
    entries[entries.length - 1].sealedAt = `2026-12-09T12:${String(index).padStart(2, '0')}:00.000Z`;
  }
  assert.equal(entries.length, HISTORY_LIMIT);
  assert.equal(entries.at(-1).reports[0].updated, `t${HISTORY_LIMIT + 4}`);
});

test('the updated-time change is shown in the same UTC format as the sealed receipt, and the raw comparison is unchanged', () => {
  const sealed = fingerprint([{ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T13:23:30.011+0530' }]);
  const compared = compareReceipt(sealed, {
    buildRaw: 'a91f',
    reports: [{ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T14:01:26.196+0530' }],
  });
  assert.equal(compared.intact, false);
  assert.deepEqual(compared.changes.map((change) => change.text), [
    'RCPT-5 was updated at 2026-12-10 08:31:26.196 UTC. When the receipt was sealed it had last been updated at 2026-12-10 07:53:30.011 UTC.',
  ]);

  // The same instant written with another offset is still a different raw stamp, as before.
  const sameInstant = compareReceipt(sealed, {
    buildRaw: 'a91f',
    reports: [{ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T07:53:30.011+0000' }],
  });
  assert.equal(sameInstant.intact, false);

  const missing = compareReceipt(fingerprint([{ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed' }]), {
    buildRaw: 'a91f',
    reports: [{ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T14:01:26.196+0530' }],
  });
  assert.match(missing.changes[0].text, /sealed it had last been updated at an unknown time\.$/);
});

test('package digest mismatch names both digests; missing digest says no longer present', () => {
  const sealed = buildFingerprint({
    release: { id: '100', key: 'RCPT-1', buildRaw: 'a91f' },
    reports: [{ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: 't1' }],
    verifier: { accountId: 'acct-1', displayName: 'Ada Lovelace' },
    sealedAt: '2026-12-09T12:05:00.000Z',
    packageDigest: 'aaaabbbbccccddddeeeeffff0000111122223333444455556666777788889999',
  });
  const swapped = compareReceipt(sealed, {
    buildRaw: 'a91f',
    reports: [{ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: 't1' }],
    packageDigest: 'bbbbccccddddeeeeffff0000111122223333444455556666777788889999aaaa',
  });
  assert.equal(swapped.intact, false);
  assert.match(swapped.changes[0].text, /The package attached now, sha256:bbbbccccdddd…, is not the package the receipt was sealed with, sha256:aaaabbbbcccc…/);

  const missing = compareReceipt(sealed, {
    buildRaw: 'a91f',
    reports: [{ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: 't1' }],
    packageDigest: null,
  });
  assert.match(missing.changes[0].text, /is no longer present on the release/);
});
