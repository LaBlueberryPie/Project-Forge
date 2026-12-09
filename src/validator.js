import { loadRelease } from './load.js';
import { gateDecision, present } from './present.js';

/** Company-managed transitions call this as the user who clicked the transition. */
export async function run(event) {
  const issueKey = event?.issue?.key;
  if (!issueKey) {
    return {
      result: false,
      errorMessage: "Can't verify. Release Receipt did not receive the work item, so this transition is blocked.",
    };
  }
  const accountId = event?.user?.accountId;
  if (!accountId) {
    return {
      result: false,
      errorMessage: "Can't verify. Release Receipt did not receive the user performing the transition, so this transition is blocked.",
    };
  }
  try {
    const presented = present(await loadRelease(issueKey, { accountId }));
    return gateDecision(presented);
  } catch {
    return {
      result: false,
      errorMessage: "Can't verify. Release Receipt could not read Jira, so this transition is blocked.",
    };
  }
}
