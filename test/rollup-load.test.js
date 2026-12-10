import assert from 'node:assert/strict';
import test from 'node:test';
import { mapLimit, shortReason } from '../src/rollup.js';

test('mapLimit keeps the original order and never runs more than the limit at once', async () => {
  let active = 0;
  let peak = 0;
  const results = await mapLimit([30, 5, 20, 1, 10, 2, 8], 3, async (ms, index) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, ms));
    active -= 1;
    return index;
  });
  assert.deepEqual(results, [0, 1, 2, 3, 4, 5, 6]);
  assert.ok(peak <= 3 && peak > 1, `peak was ${peak}`);
});

test('mapLimit handles an empty list', async () => {
  assert.deepEqual(await mapLimit([], 6, async () => 1), []);
});

test('shortReason keeps the first two sentences', () => {
  const text = 'RCPH-1 (found in the release’s change history) is not visible to you, or the link could not be resolved. Hidden evidence cannot count as a pass. Third sentence.';
  assert.equal(shortReason(text), 'RCPH-1 (found in the release’s change history) is not visible to you, or the link could not be resolved. Hidden evidence cannot count as a pass.');
  assert.equal(shortReason(''), '');
  assert.equal(shortReason('No full stop here'), 'No full stop here');
});
