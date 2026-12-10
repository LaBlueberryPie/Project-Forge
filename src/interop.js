import * as ResolverModule from '@forge/resolver';

/**
 * Forge bundles the backend with webpack. This package is "type": "module", so webpack
 * treats `import X from 'cjs-package'` the Node way: X is the whole `module.exports`,
 * and the `__esModule` flag is ignored. @forge/resolver is CommonJS with
 * `exports.default = Resolver`, so `import Resolver from '@forge/resolver'` handed back
 * `{ default: Resolver, makeResolver }` and `new Resolver()` threw
 * "out_namespaceObject is not a constructor". Walk down `.default` until a constructor shows up.
 */
export function unwrapDefault(mod, kind = 'function') {
  let current = mod;
  for (let depth = 0; depth < 4 && current != null; depth += 1) {
    if (typeof current === kind) return current;
    current = current.default;
  }
  return undefined;
}

export function resolverClass() {
  const Resolver = unwrapDefault(ResolverModule);
  if (typeof Resolver !== 'function') throw new Error('Release Receipt: @forge/resolver did not provide the Resolver class.');
  return Resolver;
}
