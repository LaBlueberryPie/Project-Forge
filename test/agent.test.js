/** Runs the Rovo action scenarios against the source, and checks the manifest wiring around them. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { handler } from '../src/index.js';
import { run } from '../src/validator.js';
import * as agent from '../src/agent.js';
import * as validator from '../src/validator.js';
import * as index from '../src/index.js';
import { agentScenarios } from './agent-scenarios.js';

for (const scenario of agentScenarios) {
  test(scenario.name, () => scenario.fn({ handler, run, agent }));
}

const manifest = yaml.load(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const { modules } = manifest;
const sources = { agent, validator, index };

test('manifest: every function handler names a real export', () => {
  for (const fn of modules.function) {
    const [file, name] = fn.handler.split('.');
    assert.equal(typeof sources[file]?.[name], 'function', fn.handler);
  }
});

test('manifest: the agent and the MCP server only use declared, read-only actions', () => {
  const actions = new Map(modules.action.map((action) => [action.key, action]));
  const functions = new Set(modules.function.map((fn) => fn.key));
  const [rovoAgent] = modules['rovo:agent'];
  const [mcp] = modules['rovo:mcp'];
  assert.deepEqual([...rovoAgent.actions].sort(), [...actions.keys()].sort());
  assert.deepEqual([...mcp.tools].sort(), [...actions.keys()].sort());
  for (const action of actions.values()) {
    assert.equal(action.actionVerb, 'GET', `${action.key} must stay read-only`);
    assert.ok(functions.has(action.function), action.function);
    assert.ok(action.description.length <= 255);
    for (const input of Object.values(action.inputs)) assert.equal(input.type, 'string');
  }
  assert.ok(rovoAgent.name.length <= 30);
  assert.ok(rovoAgent.description.length <= 255);
  for (const starter of rovoAgent.conversationStarters) assert.ok(starter.length <= 85, starter);
});

test('manifest: the agent adds no scope and no outside network access', () => {
  assert.deepEqual(Object.keys(manifest.permissions.scopes).sort(), ['read:jira-user', 'read:jira-work', 'storage:app']);
  assert.equal(manifest.permissions.external, undefined);
  assert.equal(manifest.remotes, undefined);
});

test('the agent prompt carries the rules the actions rely on', () => {
  const { prompt } = modules['rovo:agent'][0];
  for (const rule of [/call check-release/, /only when readyToShip is\s+true/, /not a pass/, /Never guess/, /cannot seal a receipt/]) {
    assert.match(prompt, rule);
  }
});
