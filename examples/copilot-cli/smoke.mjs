import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const task = 'Fix add.mjs so add(a, b) returns the sum of two numbers. Change only the operator.';
const source = (expression) => `export const add = (a, b) => ${expression};\n`;

if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  console.error('Pass --live to send the toy build and review to Copilot CLI.');
  process.exit(1);
}

const cli = fileURLToPath(new URL('../../src/cli.mjs', import.meta.url));
const worker = fileURLToPath(new URL('./worker.mjs', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'of-pilot-'));
const home = path.join(root, 'home');
const project = path.join(root, 'project');
const { HOME, PATH, LANG } = process.env;
const env = { HOME, PATH, LANG, OPENFACTORY_HOME: home, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' };

function execute(command, ...args) {
  const result = spawnSync(command, args, { cwd: project, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(result.status, 0, result.error?.message ?? `${result.stdout}\n${result.stderr}`);
}

const run = (...args) => execute(process.execPath, cli, 'run', ...args, '--with', 'toy');
const read = (file) => fs.readFileSync(file, 'utf8');

try {
  fs.mkdirSync(home);
  fs.mkdirSync(project);
  const config = { name: 'toy', command: process.execPath, minutes: 2, run: {
    builder: [worker, 'builder', 'add.mjs', '{task}'],
    reviewer: [worker, 'reviewer', 'add.mjs', '{task}'],
  } };
  fs.writeFileSync(path.join(home, 'workers.json'), JSON.stringify({ workers: [config] }));
  const original = path.join(project, 'add.mjs');
  fs.writeFileSync(original, source('a - b'));
  execute('git', 'init', '-q');
  execute('git', 'add', 'add.mjs');
  execute('git', '-c', 'user.name=Toy', '-c', 'user.email=toy@example.org', 'commit', '-qm', 'Start');

  const before = await import(pathToFileURL(original));
  assert.equal(before.add(2, 3), -1);
  console.log('Before: add(2, 3) = -1. Expected 5.');
  run(task);
  const runs = path.join(home, 'runs');
  const [id] = fs.readdirSync(runs);
  const dir = path.join(runs, id);
  const step = (n) => JSON.parse(read(path.join(dir, `${n}.json`)));
  const work = path.join(dir, 'work');
  const file = path.join(work, 'add.mjs');
  const built = read(file);
  assert.equal(step(1).changed, true);
  assert.equal(built, source('a + b'));
  const after = await import(pathToFileURL(file));
  for (const [a, b, sum] of [[2, 3, 5], [-4, 1, -3], [7, 0, 7]]) assert.equal(after.add(a, b), sum);
  console.log(`After: ${built.trim()} Three addition cases passed.`);

  run('--on', id, '--as', 'reviewer');
  const review = step(2);
  assert.equal(review.handover, 'Verdict: ready');
  assert.equal(review.verdict, 'ready');
  assert.equal(review.changed, false);
  assert.equal(read(file), built);
  assert.equal(read(original), source('a - b'));
  assert.deepEqual(fs.readdirSync(work).sort(), ['.git', 'add.mjs']);
  console.log('Original project unchanged. Reviewer changed no files.');
  console.log(review.handover);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
