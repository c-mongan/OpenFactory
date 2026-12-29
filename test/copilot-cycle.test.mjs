import './tmp.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const cycle = new URL('../examples/copilot-shared/cycle.mjs', import.meta.url);
const adapter = new URL('../examples/copilot-shared/task.mjs', import.meta.url);
const posix = { skip: process.platform === 'win32' };

function run(t, fault = '') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'of-cycle-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function worker(role, script) {
    const file = path.join(root, `${role}.mjs`);
    fs.writeFileSync(file, `import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import { main } from ${JSON.stringify(adapter.href)};
      const fault = ${JSON.stringify(fault)};
      assert.equal(process.argv[2], ${JSON.stringify(role)});
      const name = 'shipping.json';
      const read = text => JSON.parse(text).freeShippingAtCents;
      ${script}
    `);
    return pathToFileURL(file).href;
  }
  const builder = worker('builder', `
    const stale = fault === 'stale' && process.argv[3] === '--repair';
    const interveningEdit = '{"freeShippingAtCents":5002,"shippingFeeCents":499}';
    if (stale) fs.writeFileSync(name, interveningEdit);
    await main(prompt => {
      assert.ok(!stale, 'Must not send a stale edit to Copilot');
      const { task, files: [{ before }] } = JSON.parse(prompt.split('\\n').at(-1));
      if (task.includes('previous review')) {
        assert.match(task, /subtotal 5000 cents expected fee 0 but got 499 cents/);
        assert.deepEqual(JSON.parse(before), {freeShippingAtCents: 5001, shippingFeeCents: 499});
      } else {
        assert.equal(read(before), 3000);
      }
      const after = fault === 'malformed' ? 'throw new Error("not data")'
        : JSON.stringify({freeShippingAtCents: fault === 'bad repair' && read(before) === 5001 ? 5002 : 5000, shippingFeeCents: 499}) + '\\n';
      return JSON.stringify([{ name, after }]);
    }, 'fake builder');
    if (stale) {
      assert.equal(fs.readFileSync(name, 'utf8'), interveningEdit);
      console.error('Intervening edit preserved.');
    }
  `);
  const reviewer = worker('reviewer', `
    if (fault === 'edited review' && read(fs.readFileSync(name, 'utf8')) === 5000) {
      fs.appendFileSync(name, ' ');
      console.log('Verdict: ready');
    } else {
      await main(prompt => {
        const { files: [{ before, after }] } = JSON.parse(prompt.split('\\n').at(-1));
        if (read(after) === 5001) {
          assert.equal(read(before), 3000);
          if (fault === 'failed review') throw new Error('fake transport failure');
          return fault === 'false ready' ? 'Verdict: ready' : 'Verdict: not ready';
        }
        assert.equal(read(before), 3000);
        assert.equal(read(after), 5000);
        return 'Verdict: ready';
      }, 'fake reviewer');
    }
  `);
  const source = `import { cycle } from ${JSON.stringify(cycle.href)};
    cycle({ 'copilot-cli': new URL(${JSON.stringify(builder)}), 'copilot-sdk': new URL(${JSON.stringify(reviewer)}) });`;
  return spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    cwd: root, env: { HOME: root, PATH: process.env.PATH }, encoding: 'utf8', timeout: 20_000,
  });
}

test('mixed cycle runs an initial build, rejects the seeded regression, and reviews the repaired bytes', posix, t => {
  const { status, stdout, stderr } = run(t);
  assert.equal(status, 0, `${stdout}\n${stderr}`);
  assert.match(stdout, /Baseline test failed/);
  const seeded = stdout.match(/Harness seeded the negative control \(not a worker edit\): test failed.*SHA-256 (\w+)/);
  assert.ok(seeded, stdout);
  const builds = [...stdout.matchAll(/^(\S+)\/([13]) copilot-cli builder: test passed .*; SHA-256 (\w+)/gm)];
  assert.equal(builds.length, 2);
  const [[, initial, first], [, repaired, third, hash]] = builds;
  assert.deepEqual([first, third], ['1', '3']);
  assert.equal(initial, repaired);
  assert.ok(stdout.includes(`${initial}/2 copilot-sdk reviewer: Verdict: not ready; same SHA-256 ${seeded[1]}, no edits.`));
  assert.ok(stdout.includes(`Resuming ${initial} from rejected SHA-256 ${seeded[1]}.`));
  assert.ok(stdout.includes(`${repaired}/4 copilot-sdk reviewer: Verdict: ready; same SHA-256 ${hash}, no edits.`));
  assert.match(stdout, /Mixed cycle passed/);
});

for (const [fault, error] of [
  ['false ready', /Verdict: ready/],
  ['failed review', /fake reviewer failed/],
  ['edited review', /reviewer changed files/],
  ['bad repair', /Builder candidate failed the shipping behavior test/],
  ['stale', /Rejected file changed since review/],
  ['malformed', /SyntaxError/],
]) {
  test(`mixed cycle fails closed on ${fault}`, posix, t => {
    const { status, stdout, stderr } = run(t, fault);
    assert.equal(status, 1, `${stdout}\n${stderr}`);
    assert.match(stderr, error);
    if (fault === 'stale') assert.match(stderr, /Intervening edit preserved/);
    assert.doesNotMatch(stdout, /Mixed cycle passed|reviewer: Verdict: ready/);
    const rejected = ['edited review', 'bad repair', 'stale'].includes(fault);
    assert.equal(stdout.includes('reviewer: Verdict: not ready'), rejected);
  });
}

test('live entry points refuse to run without opt-in', () => {
  for (const entry of [cycle, new URL('../copilot-cli/smoke.mjs', cycle), new URL('../copilot-sdk/smoke.mjs', cycle)]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(entry)], { encoding: 'utf8', timeout: 5000 });
    assert.equal(status, 1, stderr);
    assert.equal(stdout, '');
    assert.match(stderr, /^Pass --live/);
  }
});
