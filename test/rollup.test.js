import assert from 'node:assert/strict';
import test from 'node:test';
import { HEADLINES } from '../src/model.js';
import { groupRollup } from '../src/rollup.js';

test('a fix version is settled only when every release is verified and the receipt is intact', () => {
  const groups = groupRollup([
    {
      key: 'RCPT-1',
      fixVersions: ['checkout-1.4.0'],
      headline: HEADLINES.verified,
      receiptState: 'intact',
    },
    {
      key: 'RCPT-2',
      fixVersions: ['checkout-1.4.0'],
      headline: HEADLINES.verified,
      receiptState: 'none',
    },
    {
      key: 'RCPT-8',
      fixVersions: ['billing-2.0.0'],
      headline: HEADLINES.cantVerify,
      receiptState: 'unconfirmable',
    },
    {
      key: 'RCPT-3',
      fixVersions: [],
      headline: HEADLINES.receiptBroken,
      receiptState: 'broken',
    },
  ]);
  const checkout = groups.find((group) => group.version === 'checkout-1.4.0');
  const billing = groups.find((group) => group.version === 'billing-2.0.0');
  const none = groups.find((group) => group.version === 'No fix version');
  assert.equal(checkout.settled, false);
  assert.equal(checkout.rows.length, 2);
  assert.equal(billing.settled, false);
  assert.equal(none.settled, false);
});

test('a version of sealed releases is settled', () => {
  const [group] = groupRollup([
    { key: 'RCPT-2', fixVersions: ['billing-2.0.0'], headline: HEADLINES.verified, receiptState: 'intact' },
  ]);
  assert.equal(group.settled, true);
});
