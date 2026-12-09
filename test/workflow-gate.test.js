import assert from 'node:assert/strict';
import test from 'node:test';
import { extensionAri, parseEnvironmentList, withReleaseGate, workflowUpdateBody } from '../src/workflow-gate.js';

const ari = extensionAri({
  appId: '00000000-0000-4000-8000-000000000001',
  environmentId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
});

function sample() {
  return {
    workflow: {
      id: 'workflow-1',
      name: 'Software workflow',
      isEditable: true,
      version: { id: 'version-1', versionNumber: 3 },
      transitions: [
        { id: '1', name: 'Create', type: 'INITIAL', toStatusReference: '10001', validators: [] },
        { id: '11', name: 'In Progress', type: 'DIRECTED', toStatusReference: '10002', validators: [] },
        { id: '31', name: 'Done', type: 'GLOBAL', toStatusReference: '10003', validators: [] },
        { id: '41', name: 'Release', type: 'DIRECTED', toStatusReference: '10004', validators: [] },
      ],
    },
    statuses: [
      { id: '10001', name: 'To Do', statusCategory: 'TODO', statusReference: '10001' },
      { id: '10002', name: 'In Progress', statusCategory: 'IN_PROGRESS', statusReference: '10002' },
      { id: '10003', name: 'Done', statusCategory: 'DONE', statusReference: '10003' },
      { id: '10004', name: 'Released', statusCategory: 'DONE', statusReference: '10004' },
    ],
  };
}

test('the gate is added only to transitions into Done or Released', () => {
  const { workflow, statuses } = sample();
  const result = withReleaseGate(workflow, statuses, { extensionAri: ari, ruleId: 'rule-1' });
  assert.equal(result.added, 2);
  assert.deepEqual(result.transitionNames.sort(), ['Done', 'Release']);
  const done = result.workflow.transitions.find((transition) => transition.name === 'Done');
  const progress = result.workflow.transitions.find((transition) => transition.name === 'In Progress');
  const create = result.workflow.transitions.find((transition) => transition.name === 'Create');
  assert.equal(done.validators[0].ruleKey, 'forge:expression-validator');
  assert.equal(done.validators[0].parameters.key, ari);
  assert.equal(progress.validators.length, 0);
  assert.equal(create.validators.length, 0);
  const body = workflowUpdateBody(result.workflow, statuses);
  assert.equal(body.workflows[0].isEditable, undefined);
  assert.equal(body.statuses.find((status) => status.name === 'Done').statusCategory, 'DONE');
});

test('adding the gate twice does not duplicate it', () => {
  const { workflow, statuses } = sample();
  const once = withReleaseGate(workflow, statuses, { extensionAri: ari, ruleId: 'rule-1' });
  const twice = withReleaseGate(once.workflow, statuses, { extensionAri: ari, ruleId: 'rule-2' });
  assert.equal(twice.added, 0);
  assert.equal(twice.already, 2);
  const done = twice.workflow.transitions.find((transition) => transition.name === 'Done');
  assert.equal(done.validators.length, 1);
});

test('environment ids can be read from forge list output', () => {
  assert.equal(parseEnvironmentList(JSON.stringify([
    { key: 'development', id: '11111111-1111-4111-8111-111111111111' },
    { key: 'production', id: '22222222-2222-4222-8222-222222222222' },
  ])), '22222222-2222-4222-8222-222222222222');
  assert.equal(
    parseEnvironmentList('development 11111111-1111-4111-8111-111111111111\nproduction 33333333-3333-4333-8333-333333333333'),
    '33333333-3333-4333-8333-333333333333',
  );
});
