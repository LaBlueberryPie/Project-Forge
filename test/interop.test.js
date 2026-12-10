import assert from 'node:assert/strict';
import test from 'node:test';
import { resolverClass, unwrapDefault } from '../src/interop.js';

test('the Resolver class is found, and can be constructed', () => {
  const Resolver = resolverClass();
  const resolver = new Resolver();
  resolver.define('ping', async () => 'pong');
  assert.equal(typeof resolver.getDefinitions(), 'function');
});

test('unwrapDefault walks through CommonJS default wrappers', () => {
  class Thing {}
  assert.equal(unwrapDefault(Thing), Thing);
  assert.equal(unwrapDefault({ default: Thing }), Thing);
  assert.equal(unwrapDefault({ default: { default: Thing } }), Thing);
  assert.equal(unwrapDefault({ makeThing: () => 1 }), undefined);
  assert.equal(unwrapDefault(null), undefined);
});
