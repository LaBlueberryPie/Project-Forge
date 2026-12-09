import { HEADLINES } from '../src/model.js';

export const fieldsOk = {
  build: { ok: true, id: 'customfield_10050', name: 'RR Build ID' },
  result: { ok: true, id: 'customfield_10051', name: 'RR Test Result' },
  evidence: { ok: true, id: 'customfield_10052', name: 'RR Evidence Keys' },
};

export function releaseInput(overrides = {}) {
  return {
    isRelease: true,
    readError: null,
    release: {
      id: '100',
      key: 'RCPT-1',
      summary: 'Release checkout service',
      buildRaw: 'a91f',
      fixVersions: ['checkout-1.4.0'],
    },
    fields: fieldsOk,
    evidenceParse: { ok: true, invalid: [], keys: [] },
    reports: [],
    receipt: null,
    history: [],
    ...overrides,
  };
}

export function report(overrides = {}) {
  return {
    id: '200',
    key: 'RCPT-4',
    summary: 'Test report for checkout service build 7b42',
    accessible: true,
    unresolved: false,
    buildRaw: '7b42',
    resultRaw: 'Passed',
    updated: '2026-12-09T12:00:00.000+0000',
    ...overrides,
  };
}

export function expectNotGreen(t, presented) {
  t.notEqual(presented.headline, HEADLINES.verified);
  t.notEqual(presented.tone, 'success');
  t.notEqual(presented.appearance, 'success');
  t.equal(presented.canSeal, false);
}
