import assert from 'node:assert/strict';
import test from 'node:test';
import { agree, joinNames } from '../src/grammar.js';
import { decideLive } from '../src/verdict.js';

test('joinNames and agree', () => {
  assert.equal(joinNames(['A']), 'A');
  assert.equal(joinNames(['A', 'B']), 'A and B');
  assert.equal(joinNames(['A', 'B', 'C']), 'A, B and C');
  assert.equal(agree(1, 'is', 'are'), 'is');
  assert.equal(agree(2, 'is', 'are'), 'are');
});

const failed = (key) => ({ id: key, key, klass: 'fail_match' });

test('one failed report on this build: "covers"', () => {
  const live = decideLive({ releaseBuildRaw: 'a91f', reports: [failed('RCPT-3')], evidenceIndexOk: true });
  assert.equal(live.detail, 'RCPT-3 covers a91f and failed.');
});

test('several failed reports on this build: "cover"', () => {
  const live = decideLive({ releaseBuildRaw: 'a91f', reports: [failed('RCPT-3'), failed('RCPT-4')], evidenceIndexOk: true });
  assert.equal(live.detail, 'RCPT-3 and RCPT-4 cover a91f and failed.');
});

test('verified detail agrees too', () => {
  const one = decideLive({ releaseBuildRaw: 'a91f', reports: [{ id: 'RCPT-2', key: 'RCPT-2', klass: 'pass_match' }], evidenceIndexOk: true });
  const two = decideLive({ releaseBuildRaw: 'a91f', reports: [{ id: 'RCPT-2', key: 'RCPT-2', klass: 'pass_match' }, { id: 'RCPT-5', key: 'RCPT-5', klass: 'pass_match' }], evidenceIndexOk: true });
  assert.equal(one.detail, 'Every linked test report covers a91f and passed (RCPT-2).');
  assert.equal(two.detail, 'All linked test reports cover a91f and passed (RCPT-2 and RCPT-5).');
});
