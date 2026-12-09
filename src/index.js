import Resolver from '@forge/resolver';
import { loadRelease, loadRollup, sealRelease } from './load.js';
import { present } from './present.js';

const resolver = new Resolver();

resolver.define('getReceipt', async ({ context }) => {
  const issueKey = context.extension?.issue?.key;
  if (!issueKey) {
    return present({
      isRelease: true,
      readError: 'missing',
      release: {},
      reports: [],
      history: [],
    });
  }
  return present(await loadRelease(issueKey));
});

resolver.define('sealReceipt', async ({ context }) => {
  const issueKey = context.extension?.issue?.key;
  if (!issueKey) {
    return {
      ok: false,
      presented: present({
        isRelease: true,
        readError: 'missing',
        release: {},
        reports: [],
        history: [],
      }),
    };
  }
  return sealRelease(issueKey, context.accountId);
});

resolver.define('getRollup', async ({ context }) => loadRollup(context.extension?.project?.key));

export const handler = resolver.getDefinitions();
