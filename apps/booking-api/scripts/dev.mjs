// Cross-platform dev runner: build once, then tsc --watch + node --watch.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const run = (args) => spawnSync(process.execPath, [tsc, ...args], { stdio: 'inherit' });

if (run(['-p', 'tsconfig.build.json']).status !== 0)
  console.error('Initial build failed; watching for fixes.');

const children = [
  spawn(process.execPath, [tsc, '-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput'], {
    stdio: 'inherit',
  }),
  spawn(process.execPath, ['--watch', '--env-file-if-exists=.env', 'dist/main.js'], {
    stdio: 'inherit',
  }),
];
const stop = () => children.forEach((c) => c.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((c) => c.on('exit', stop));
