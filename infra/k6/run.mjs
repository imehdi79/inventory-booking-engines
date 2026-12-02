// Runs a k6 contention script through the grafana/k6:2.4.0 Docker image (Windows, macOS, Linux).
// Usage: node infra/k6/run.mjs <inventory|booking|all> [--base-url URL] [--attempts N]
// Extra env (KEEP, SKU, DAYS_OUT, ...) passes through to the script.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const which = args[0] && !args[0].startsWith('--') ? args[0] : 'all';
const targets = { inventory: 4101, booking: 4102 };
const names = which === 'all' ? Object.keys(targets) : [which];
if (names.some((n) => !(n in targets))) {
  console.error(
    'usage: node infra/k6/run.mjs <inventory|booking|all> [--base-url URL] [--attempts N]',
  );
  process.exit(2);
}

let failed = false;
for (const name of names) {
  const base = flag('--base-url') ?? `http://host.docker.internal:${targets[name]}`;
  const passthrough = [
    'ATTEMPTS',
    'KEEP',
    'SKU',
    'WAREHOUSE',
    'DAYS_OUT',
    'ROOM_TYPE',
    'PROPERTY_CODE',
    'USER_EMAIL',
    'USER_PASSWORD',
  ];
  const env = passthrough
    .filter((k) => process.env[k])
    .flatMap((k) => ['-e', `${k}=${process.env[k]}`]);
  if (flag('--attempts')) env.push('-e', `ATTEMPTS=${flag('--attempts')}`);
  const r = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '-i',
      '--add-host=host.docker.internal:host-gateway',
      '-v',
      `${dir}:/scripts:ro`,
      '-e',
      `BASE_URL=${base}`,
      ...env,
      'grafana/k6:2.4.0',
      'run',
      `/scripts/${name}-contention.js`,
    ],
    { encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'] },
  );
  process.stdout.write(r.stdout ?? '');
  process.stderr.write(r.stderr ?? '');
  if (r.status !== 0 || /RESULT: FAIL/.test((r.stdout ?? '') + (r.stderr ?? ''))) failed = true;
}
process.exit(failed ? 1 : 0);
