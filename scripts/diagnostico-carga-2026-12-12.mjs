// Reproduce los casos de la revisión sin extraer fragmentos por número de línea.
// No se conecta a servicios externos. La verificación SQL aislada es opcional.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const suites = [
  'catalog-feed-pagination', 'catalog-effective-pages', 'catalog-browse-resilience',
  'catalog-tab-retention', 'catalog-request-cache', 'notifications-inbox', 'auth-session-recovery',
];
function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(['--test', ...suites.map(name => 'scripts/tests/' + name + '.test.mjs')]);
if (process.argv[2]) run(['scripts/verify-catalog-effective-pages.mjs', resolve(process.argv[2])]);
