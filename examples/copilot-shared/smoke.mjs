import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeEnv } from './task.mjs';

const cli = fileURLToPath(new URL('../../src/cli.mjs', import.meta.url));
const files = ['price.txt', 'fee.txt'];
const task = 'Fix both text files. Set price.txt to exactly 12 and fee.txt to exactly 3. Both must be correct; the total must be 15. Do not add spaces or newlines.';
const before = ['8', '2'];
const corrected = ['12', '3'];
const wrong = ['12', '4'];

export function withSmoke(files, workers, exercise) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'of-copilot-smoke-'));
  const home = path.join(root, 'home');
  const runs = path.join(home, 'runs');
  const env = { ...runtimeEnv(), OPENFACTORY_HOME: home, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' };
  const write = (dir, values) => files.forEach((name, i) => fs.writeFileSync(path.join(dir, name), values[i]));

  function execute(cwd, expected, command, ...args) {
    const result = spawnSync(command, args, {
      cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 135_000,
    });
    assert.equal(result.status, expected, result.error?.message ?? `${result.stdout}\n${result.stderr}`);
    return result.stdout;
  }
  function run(project, expected, worker, ...args) {
    return execute(project, expected, process.execPath, cli, 'run', ...args, '--with', worker);
  }
  function createProject(name, values) {
    const project = path.join(root, name);
    fs.mkdirSync(project);
    write(project, values);
    const git = (...args) => execute(project, 0, 'git', ...args);
    git('init', '-q');
    git('add', '--', ...files);
    git('-c', 'user.name=Toy', '-c', 'user.email=toy@example.org', 'commit', '-qm', 'Start');
    return project;
  }
  function start(project, worker, task) {
    const previous = fs.existsSync(runs) ? fs.readdirSync(runs) : [];
    run(project, 0, worker, task);
    const created = fs.readdirSync(runs).filter(id => !previous.includes(id));
    assert.equal(created.length, 1, 'Expected one new OpenFactory task.');
    const [id] = created;
    const dir = path.join(runs, id);
    const step = n => JSON.parse(fs.readFileSync(path.join(dir, `${n}.json`), 'utf8'));
    return { id, work: path.join(dir, 'work'), step };
  }

  try {
    fs.mkdirSync(home);
    const config = Object.entries(workers).map(([name, entry]) => {
      const worker = fileURLToPath(entry);
      const forRole = role => [worker, role, ...files, '{task}'];
      return { name, command: process.execPath, minutes: 2, run: {
        builder: forRole('builder'), reviewer: forRole('reviewer'),
      } };
    });
    const configure = workers => fs.writeFileSync(path.join(home, 'workers.json'), JSON.stringify({ workers }));
    configure(config);
    function repair(project, worker, id, digest, feedback) {
      assert.equal(files.length, 1);
      const entry = config.find(w => w.name === worker);
      const [script, role, ...args] = entry.run.builder;
      const builder = [script, role, '--repair', digest, feedback, ...args];
      configure([{ ...entry, run: { ...entry.run, builder } }]);
      try {
        run(project, 0, worker, '--on', id);
      } finally {
        configure(config);
      }
    }
    exercise({ createProject, run, start, write, repair });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export function smoke(entry) {
  if (process.argv.length !== 3 || process.argv[2] !== '--live') {
    console.error('Pass --live to send the synthetic build and two reviews to Copilot.');
    process.exitCode = 1;
    return;
  }
  const contents = dir => files.map(name => fs.readFileSync(path.join(dir, name), 'utf8'));
  const total = values => values.map(Number).reduce((a, b) => a + b, 0);
  withSmoke(files, { toy: entry }, ({ createProject, run, start, write }) => {
    const project = createProject('project', before);
    assert.equal(total(contents(project)), 10);

    const { id, step, work } = start(project, 'toy', task);
    assert.deepEqual(contents(work), corrected);
    assert.equal(total(contents(work)), 15);
    assert.equal(step(1).changed, true);
    console.log('Builder changed both files. The known fixture total went from 10 to 15.');

    for (const [n, expected, values, verdict] of [
      [2, 0, corrected, 'ready'], [3, 1, wrong, 'not ready'],
    ]) {
      if (expected) {
        write(work, values);
        assert.equal(total(contents(work)), 16);
      }
      const report = run(project, expected, 'toy', '--on', id, '--as', 'reviewer');
      const review = step(n);
      assert.equal(review.ok, true, report);
      assert.equal(review.handover, `Verdict: ${verdict}`);
      assert.equal(review.verdict, verdict);
      assert.equal(review.changed, false);
      assert.deepEqual(contents(work), values);
      console.log(`${review.handover}. Reviewer changed no files.`);
    }
    assert.deepEqual(contents(project), before);
    assert.deepEqual(fs.readdirSync(work).sort(), ['.git', ...[...files].sort()]);
    console.log('Original project unchanged.');
  });
}
