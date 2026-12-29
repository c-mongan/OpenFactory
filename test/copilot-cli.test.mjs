import './tmp.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CLI, ROOT, commit, project } from './helpers.mjs';
import { program } from '../src/read.mjs';
import { prompt } from '../src/run.mjs';

const worker = path.join(ROOT, 'examples/copilot-cli/worker.mjs');
const posix = { skip: process.platform === 'win32' };
const task = 'Replace the greeting with Bonjour.';
const original = 'Hello everyone.\n';

function rig() {
  const dir = commit(project({ 'hello.txt': original, 'other.txt': 'private contents' }));
  const home = project({}, { git: false });
  const bin = project({}, { git: false });
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  fs.symlinkSync(program('git', dir), path.join(bin, 'git'));
  const env = { ...process.env, PATH: bin, OPENFACTORY_HOME: home, PRIVATE_MARKER: 'private' };
  const command = (role) => [worker, role, 'hello.txt', '{task}'];
  const config = { name: 'fake', command: process.execPath, run: { builder: command('builder'), reviewer: command('reviewer') } };
  fs.writeFileSync(path.join(home, 'workers.json'), JSON.stringify({ workers: [config] }));
  const calls = path.join(bin, 'calls');
  const respond = (reply, status = 0) => fs.writeFileSync(path.join(bin, 'copilot'), `#!/usr/bin/env node
    const args = process.argv.slice(2);
    const fs = require('node:fs');
    if (fs.readdirSync('.').length || process.env.PRIVATE_MARKER || process.env.OPENFACTORY_HOME ||
        !args.includes('--available-tools') || args[args.indexOf('--available-tools') + 1] !== '--disable-builtin-mcps' ||
        args.some(a => a.startsWith('--allow')) || args.at(-2) !== '-p') process.exit(9);
    fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ cwd: process.cwd(), input: JSON.parse(args.at(-1).split('\\n').at(-1)) }) + '\\n');
    console.error('private log');
    console.log(${JSON.stringify(reply)});
    process.exitCode = ${status};
  `, { mode: 0o700 });
  const run = (...args) => spawnSync(process.execPath, [CLI, 'run', ...args, '--with', 'fake'], { cwd: dir, env, encoding: 'utf8' });
  const build = (reply, status) => {
    respond(reply, status);
    const result = run(task);
    const runs = path.join(home, 'runs');
    const [id] = fs.readdirSync(runs);
    const at = path.join(runs, id);
    const read = (name) => fs.readFileSync(path.join(at, name), 'utf8');
    const review = (answer, code) => {
      respond(answer, code);
      return run('--on', id, '--as', 'reviewer');
    };
    return { result, review, read, at };
  };
  return { build, dir, calls, env };
}

for (const [after, verdict] of [['Bonjour.\n', 'ready'], ['Goodbye.\n', 'not ready']]) {
  test(`OpenFactory reviews the actual text change as ${verdict}`, posix, () => {
    const { build, dir, calls } = rig();
    const { result, review, read } = build(JSON.stringify([after]));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(read('work/hello.txt'), after);
    assert.equal(read('1.md'), 'Done: updated hello.txt. Tests not run by the worker.\n');
    assert.equal(read('1.log'), '');
    const checked = review(`Verdict: ${verdict}`);
    assert.equal(checked.status, verdict === 'ready' ? 0 : 1, checked.stdout + checked.stderr);
    assert.equal(read('2.md'), `Verdict: ${verdict}\n`);
    const step = JSON.parse(read('2.json'));
    assert.equal(step.ok, true);
    assert.equal(step.changed, false);
    assert.equal(step.verdict, verdict);
    assert.equal(read('work/hello.txt'), after);
    assert.equal(fs.readFileSync(path.join(dir, 'hello.txt'), 'utf8'), original);
    const requests = fs.readFileSync(calls, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    const input = { task, target: 'hello.txt', before: original };
    assert.deepEqual(requests.map((r) => r.input), [input, { ...input, after }]);
    assert.notEqual(requests[0].cwd, requests[1].cwd);
  });
}

test('reject malformed replacements, unsafe text, unchanged files and nonzero CLI exits', posix, () => {
  for (const [reply, status] of [
    ['private output'], ['{"path":"other.txt","text":"oops"}'], ['["one","two"]'],
    [JSON.stringify([original])], [JSON.stringify(['x'.repeat(4097)])],
    [JSON.stringify(['ghp_' + 'x'.repeat(32)])], ['["Bonjour"]', 2],
  ]) {
    const { result, read } = rig().build(reply, status);
    assert.equal(result.status, 1);
    assert.equal(read('work/hello.txt'), original);
    assert.equal(read('1.md'), '');
    assert.match(read('1.log'), status ? /^Copilot CLI failed/ : /^Invalid/);
    assert.doesNotMatch(read('1.log'), /private/);
  }
});

test('no verdict from CLI errors, chatter or workflow replies', posix, () => {
  const { review, read } = rig().build('["Wrong"]');
  for (const [i, reply] of ['private output\nVerdict: ready', 'Next: end', '', 'Verdict: ready'].entries()) {
    const result = review(reply, i === 3 ? 1 : 0);
    assert.equal(result.status, 1);
    assert.equal(read(`${i + 2}.md`), '');
    assert.doesNotMatch(read(`${i + 2}.log`), /private/);
  }
});

test('refuse workflows, paths, links, keys and unreviewed changes before calling Copilot', posix, () => {
  const { build, calls, env } = rig();
  const { at, review } = build('["Wrong"]');
  const cwd = path.join(at, 'work');
  const text = prompt({ ...JSON.parse(fs.readFileSync(path.join(at, 'task.json'))), steps: [] }, 'builder');
  for (const [target, message] of [['hello.txt', text + '\nNext: end'], ['../hello.txt', text]]) {
    const result = spawnSync(process.execPath, [worker, 'builder', target, message], { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /standalone|project root/);
  }
  fs.writeFileSync(path.join(cwd, 'extra.txt'), 'private');
  assert.equal(review('Verdict: ready').status, 1);
  fs.unlinkSync(path.join(cwd, 'extra.txt'));
  const file = path.join(cwd, 'hello.txt');
  fs.chmodSync(file, 0o755);
  assert.equal(review('Verdict: ready').status, 1);
  fs.chmodSync(file, 0o644);
  fs.writeFileSync(file, 'ghp_' + 'x'.repeat(32));
  assert.equal(review('Verdict: ready').status, 1);
  fs.unlinkSync(file);
  fs.symlinkSync('other.txt', file);
  assert.equal(review('Verdict: ready').status, 1);
  assert.equal(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 1);
});
