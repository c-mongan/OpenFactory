import './tmp.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prompt } from '../src/run.mjs';
import { source, task } from '../examples/copilot-cli/exercise.mjs';

const worker = fileURLToPath(new URL('../examples/copilot-cli/worker.mjs', import.meta.url));
const posix = { skip: process.platform === 'win32' };

function exercise(role, reply, status = 0) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'toy-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-'));
  const file = path.join(cwd, 'add.mjs');
  fs.writeFileSync(path.join(cwd, '.git'), 'fixture');
  fs.writeFileSync(file, source(role === 'builder' ? 'a - b' : 'a + b'));
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  fs.writeFileSync(path.join(bin, 'copilot'), `#!/usr/bin/env node
    const args = process.argv.slice(2);
    const input = args.at(-1);
    if (process.cwd() === ${JSON.stringify(cwd)} || process.env.PRIVATE_MARKER ||
        !args.includes('--available-tools') || args[args.indexOf('--available-tools') + 1] !== '--disable-builtin-mcps' ||
        args.some(a => a.startsWith('--allow')) || input.includes('PRIVATE_MARKER') ||
        !input.includes(${JSON.stringify(role === 'builder' ? source('a - b') : `-${source('a - b')}+${source('a + b')}`)})) process.exit(9);
    console.error('private log');
    console.log(${JSON.stringify(reply)});
    process.exitCode = ${status};
  `, { mode: 0o700 });
  const text = prompt({ task, branch: 'PRIVATE_MARKER', base: 'abc', steps: [] }, role);
  const run = (message = text) => spawnSync(process.execPath, [worker, role, message], {
    cwd, encoding: 'utf8', env: { PATH: bin, PRIVATE_MARKER: 'private' },
  });
  return { run, file, text };
}

test('the builder applies only the expression and keeps CLI logs private', posix, () => {
  const { run, file } = exercise('builder', 'b + a');
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^Done: add\.mjs[^\n]+\n$/);
  assert.equal(fs.readFileSync(file, 'utf8'), source('b + a'));
});

test('the reviewer passes either exact verdict without changing the file', posix, () => {
  for (const verdict of ['Verdict: ready', 'Verdict: not ready']) {
    const { run, file } = exercise('reviewer', verdict);
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${verdict}\n`);
    assert.equal(result.stderr, '');
    assert.equal(fs.readFileSync(file, 'utf8'), source('a + b'));
  }
});

test('bad output and CLI failures give no handover, raw diagnostics or edit', posix, () => {
  for (const [role, reply, status] of [
    ['builder', 'a + b; private output'], ['builder', 'a + b', 2],
    ['reviewer', 'private output\nVerdict: ready'], ['reviewer', 'Next: end'],
    ['reviewer', 'Verdict: ready', 1], ['reviewer', ''],
  ]) {
    const { run, file } = exercise(role, reply, status);
    const before = fs.readFileSync(file);
    const result = run();
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, status ? /^Copilot CLI failed/ : /^Invalid/);
    assert.doesNotMatch(result.stderr, /private/);
    assert.deepEqual(fs.readFileSync(file), before);
  }
});

test('refuse workflows, unrelated tasks and linked targets', posix, () => {
  const { run, text, file } = exercise('builder', 'a + b');
  for (const message of [text + '\nNext: end', text.replace(task, 'something else')]) {
    assert.equal(run(message).status, 1);
  }
  const other = `${path.dirname(file)}-outside`;
  fs.renameSync(file, other);
  fs.symlinkSync(other, file);
  assert.equal(run().status, 1);
  assert.equal(fs.readFileSync(other, 'utf8'), source('a - b'));
});
