// Runs the Forge CLI's own linter (the rules behind `forge lint`: manifest and source)
// without a login, so it can run in CI or before `forge login`. Run from the app root.
// Feature gates that would be fetched from Atlassian are answered "default".
const path = require('path');
const cli = path.join(process.cwd(), 'node_modules/@forge/cli');
const req = (m) => require(require.resolve(m, { paths: [cli] }));
const shared = req('@forge/cli-shared');
const { LintService } = require(path.join(cli, 'out/service/lint-service.js'));
const { reportLintResults, problemCount } = req('@forge/lint');
const statsig = new Proxy({}, { get: (_, name) => (name === 'then' ? undefined : async () => undefined) });
(async () => {
  const reader = new shared.FileSystemReader();
  const config = new shared.ConfigFile(new shared.FileSystemReader(), new shared.FileSystemWriter());
  const logger = { info: console.log, warn: console.log, error: console.log, debug() {}, trace() {} };
  const service = new LintService(config, reader, statsig);
  const { lintResults } = await service.run('development', { fix: false }, logger);
  reportLintResults(logger, lintResults);
  const count = problemCount(lintResults);
  console.log(JSON.stringify(count));
  process.exit(count.errors ? 1 : 0);
})().catch((e) => { console.error('LINT CRASH', e); process.exit(2); });
