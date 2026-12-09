import { GATE_MODULE_KEY } from './model.js';

export function extensionAri({ appId, environmentId, moduleKey = GATE_MODULE_KEY }) {
  return `ari:cloud:ecosystem::extension/${appId}/${environmentId}/static/${moduleKey}`;
}

export function parseEnvironmentList(output) {
  const text = String(output || '').trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : parsed.environments || parsed.values || [];
    const production = list.find((item) => item && (item.key === 'production' || item.name === 'production' || item.type === 'PRODUCTION'));
    const chosen = production || list[0];
    return chosen?.id || chosen?.environmentId || null;
  } catch {
    const line = text.split('\n').find((row) => /production/i.test(row) && /[0-9a-f-]{36}/i.test(row));
    const match = (line || text).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    return match ? match[0] : null;
  }
}

/**
 * Add the Forge validator to every non-create transition into a Done-category
 * status. Already-present rules are left alone. The returned workflow is the
 * search payload with that one change, ready to send back to workflows/update.
 */
export function withReleaseGate(workflow, statuses, { extensionAri: ari, ruleId }) {
  const doneRefs = new Set(
    (statuses || [])
      .filter((status) => status.statusCategory === 'DONE' || /^done$|^released$/i.test(status.name || ''))
      .map((status) => String(status.statusReference || status.id)),
  );
  let added = 0;
  let already = 0;
  const transitions = (workflow.transitions || []).map((transition) => {
    if (transition.type === 'INITIAL') return transition;
    if (!doneRefs.has(String(transition.toStatusReference))) return transition;
    const validators = transition.validators || [];
    const present = validators.some((rule) => ruleKey(rule) === ari || String(ruleKey(rule)).endsWith(`/static/${GATE_MODULE_KEY}`));
    if (present) {
      already += 1;
      return transition;
    }
    added += 1;
    return {
      ...transition,
      validators: [
        ...validators,
        {
          ruleKey: 'forge:expression-validator',
          parameters: {
            key: ari,
            config: '{}',
            id: ruleId,
            disabled: 'false',
            tag: 'release-receipt',
          },
        },
      ],
    };
  });
  const names = transitions
    .filter((transition) => (transition.validators || []).some((rule) => String(ruleKey(rule)).endsWith(`/static/${GATE_MODULE_KEY}`)))
    .map((transition) => transition.name);
  return {
    workflow: { ...workflow, transitions },
    added,
    already,
    transitionNames: names,
  };
}

export function workflowUpdateBody(workflow, statuses) {
  const rest = { ...workflow };
  delete rest.isEditable;
  delete rest.self;
  return {
    statuses: (statuses || []).map((status) => ({
      id: status.id,
      name: status.name,
      description: status.description || '',
      statusCategory: status.statusCategory,
      statusReference: status.statusReference || status.id,
    })),
    workflows: [rest],
  };
}

function ruleKey(rule) {
  return rule?.parameters?.key || rule?.key || '';
}
