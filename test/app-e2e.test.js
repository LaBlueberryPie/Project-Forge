/** Runs the end-to-end scenarios (test/scenarios.js) against the source entry points. */
import test from 'node:test';
import { handler } from '../src/index.js';
import { run } from '../src/validator.js';
import { scenarios } from './scenarios.js';

for (const scenario of scenarios) {
  test(`e2e: ${scenario.name}`, () => scenario.fn({ handler, run }));
}
