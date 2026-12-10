import * as ForgeReact from '@forge/react';

/**
 * @forge/react is CommonJS and exposes the reconciler as `exports.default`. Bundlers
 * that honour `__esModule` give it to `import X from`, but this package is
 * `"type": "module"`, and Node-style interop hands back the whole exports object
 * instead (esbuild does this, and `X.render` is then undefined). Accept both shapes.
 */
const candidate = ForgeReact.default;
const ForgeReconciler = candidate && typeof candidate.render === 'function' ? candidate : candidate?.default;

export function renderRoot(element) {
  if (!ForgeReconciler || typeof ForgeReconciler.render !== 'function') {
    throw new Error('Release Receipt: @forge/react did not provide ForgeReconciler.render.');
  }
  ForgeReconciler.render(element);
}
