// Browser stand-in for @forge/bridge. window.__RR_FIXTURE maps a resolver name to
// { value } (resolves), { error } (rejects, like a resolver that throws) or { hang: true }.
export function invoke(name) {
  const fixture = (window.__RR_FIXTURE || {})[name];
  console.log(`invoke ${name}`);
  if (!fixture || fixture.hang) return new Promise(() => {});
  if (fixture.error) return Promise.reject(new Error(fixture.error));
  return Promise.resolve(fixture.value);
}
export const view = { getContext: async () => ({}) };
