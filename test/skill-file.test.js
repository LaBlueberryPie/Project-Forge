/**
 * skills/release-receipt/SKILL.md is the open skill file for third-party agents.
 * Keep it in step with the manifest and the agent's real output.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';

const skill = readFileSync(new URL('../skills/release-receipt/SKILL.md', import.meta.url), 'utf8');
const manifest = yaml.load(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const agentSource = readFileSync(new URL('../src/agent.js', import.meta.url), 'utf8');
const presentSource = readFileSync(new URL('../src/present.js', import.meta.url), 'utf8');

test('front matter has a name and a description', () => {
  const match = skill.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, 'front matter');
  const meta = yaml.load(match[1]);
  assert.equal(meta.name, 'release-receipt');
  assert.ok(meta.description.length > 40 && meta.description.length <= 1024);
});

test('the endpoint uses this app id', () => {
  const appId = manifest.app.id.split('/').pop();
  assert.ok(skill.includes(`https://mcp.atlassian.com/forge/${appId}`));
});

test('every MCP tool is documented, with its inputs', () => {
  const tools = manifest.modules['rovo:mcp'][0].tools;
  for (const key of tools) {
    assert.ok(skill.includes(`### ${key}`), key);
    const action = manifest.modules.action.find((a) => a.key === key);
    for (const input of Object.keys(action.inputs)) assert.ok(skill.includes(`\`${input}\``), `${key}.${input}`);
  }
});

test('every verdict the agent can return is explained', () => {
  const verdicts = new Set([...agentSource.matchAll(/(?:return|verdict:) '([a-z_]+)'/g)].map((m) => m[1]));
  assert.ok(verdicts.size >= 5);
  for (const v of verdicts) assert.ok(skill.includes(`\`${v}\``), v);
});

test('every receipt state is explained', () => {
  const states = new Set([...presentSource.matchAll(/receiptState(?:\s*[:=]\s*|\s*=\s*input\.receipt \? )'([a-z]+)'/g)].map((m) => m[1]));
  for (const s of ['none', 'intact', 'broken', 'unconfirmable']) states.add(s);
  for (const s of states) assert.ok(skill.includes(`\`${s}\``), s);
});

test('the result fields it names are the ones the agent returns', () => {
  for (const field of ['headline', 'verdict', 'explanation', 'readyToShip', 'doneGate', 'receipt', 'reports', 'complete', 'everyReleaseSealedAndVerified']) {
    assert.ok(agentSource.includes(field), `agent returns ${field}`);
    assert.ok(skill.includes(`\`${field}\``) || skill.includes(`\`${field}:`), `skill names ${field}`);
  }
});

test('the submission text names the real tools, server and endpoint', () => {
  const appId = manifest.app.id.split('/').pop();
  const tools = manifest.modules['rovo:mcp'][0].tools;
  for (const file of ['DEVPOST.md', 'JUDGE-SETUP.md']) {
    const text = readFileSync(new URL(`../submission/${file}`, import.meta.url), 'utf8');
    for (const key of tools) assert.ok(text.includes(`\`${key}\``), `${file} names ${key}`);
    assert.ok(text.includes(`https://mcp.atlassian.com/forge/${appId}`), `${file} has the MCP address`);
    assert.ok(!/there is no ai/i.test(text), `${file} still says there is no AI`);
  }
  const devpost = readFileSync(new URL('../submission/DEVPOST.md', import.meta.url), 'utf8');
  assert.ok(devpost.includes(`console/install/${appId}`), 'DEVPOST.md has the install link');
  const agent = manifest.modules['rovo:agent'][0];
  for (const starter of agent.conversationStarters) {
    const words = starter.replace(/\?$/, '');
    assert.ok(devpost.includes(words), `DEVPOST.md quotes the starter "${starter}"`);
  }
});
