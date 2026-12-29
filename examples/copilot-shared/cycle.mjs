import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withSmoke } from './smoke.mjs';

const file = 'shipping.json';
const task = 'Fix the shop shipping policy by editing only shipping.json. It must contain exactly two integer fields: freeShippingAtCents and shippingFeeCents. Charge 499 cents for subtotals under 5000 cents and 0 cents for subtotals of 5000 cents or more. The host applies free shipping when subtotal >= freeShippingAtCents.';
const policy = (threshold, fee) => `${JSON.stringify({ freeShippingAtCents: threshold, shippingFeeCents: fee })}\n`;
const original = policy(3000, 799);
const seeded = policy(5001, 499);
const subtotals = [0, 4999, 5000, 5001];
const expectedFees = [499, 499, 0, 0];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const summary = fees => subtotals.map((subtotal, i) => `${subtotal}→${fees[i]}`).join(', ');

function check(dir) {
  assert.deepEqual(fs.readdirSync(dir).sort(), ['.git', file]);
  const location = path.join(dir, file);
  const stat = fs.lstatSync(location);
  assert.ok(stat.isFile() && stat.nlink === 1 && !(stat.mode & 0o111) && stat.size <= 4096,
    'Expected a small regular shipping.json data file.');
  const bytes = fs.readFileSync(location);
  const data = JSON.parse(bytes.toString('utf8'));
  assert.deepEqual(Object.keys(data ?? {}).sort(), ['freeShippingAtCents', 'shippingFeeCents']);
  const { freeShippingAtCents, shippingFeeCents } = data;
  assert.ok([freeShippingAtCents, shippingFeeCents].every(n => Number.isSafeInteger(n) && n >= 0),
    'Expected nonnegative integer cents.');
  return { bytes, fees: subtotals.map(subtotal => subtotal >= freeShippingAtCents ? 0 : shippingFeeCents) };
}

export function cycle(workers) {
  withSmoke([file], workers, ({ createProject, run, start, write }) => {
    const project = createProject('project', [original]);
    const baseline = check(project);
    assert.deepEqual(baseline.fees, [799, 0, 0, 0]);
    console.log(`Baseline test failed (subtotal→fee in cents): ${summary(baseline.fees)}; expected ${summary(expectedFees)}.`);

    function build(from, prompt) {
      const candidate = start(from, 'copilot-cli', prompt);
      const step = candidate.step(1);
      assert.ok(step.ok && step.changed && step.worker === 'copilot-cli' && step.role === 'builder',
        'Expected a successful Copilot CLI build that changed files.');
      const result = check(candidate.work);
      assert.deepEqual(result.fees, expectedFees, 'Builder candidate failed the shipping behavior test.');
      console.log(`${candidate.id}/1 copilot-cli builder: test passed (${summary(result.fees)}); SHA-256 ${digest(result.bytes)}.`);
      return { ...candidate, ...result };
    }

    function review(from, candidate, bytes, verdict) {
      const report = run(from, verdict === 'ready' ? 0 : 1, 'copilot-sdk', '--on', candidate.id, '--as', 'reviewer');
      const step = candidate.step(2);
      assert.ok(step.ok && !step.changed && step.worker === 'copilot-sdk' && step.role === 'reviewer' &&
        step.handover === `Verdict: ${verdict}` && step.verdict === verdict, report);
      assert.deepEqual(check(candidate.work).bytes, bytes, 'Reviewed bytes differ from tested bytes.');
      console.log(`${candidate.id}/2 copilot-sdk reviewer: ${step.handover}; same SHA-256 ${digest(bytes)}, no edits.`);
    }

    const initial = build(project, task);
    write(initial.work, [seeded]);
    const negative = check(initial.work);
    assert.deepEqual(negative.fees, [499, 499, 499, 0]);
    console.log(`Harness seeded the negative control (not a worker edit): test failed. At 5000 cents expected 0, got ${negative.fees[2]}; SHA-256 ${digest(negative.bytes)}.`);
    review(project, initial, negative.bytes, 'not ready');

    const repairBase = createProject('repair', [negative.bytes]);
    const feedback = `The previous review was not ready. The host test at subtotal 5000 cents expected fee 0 but got ${negative.fees[2]} cents.`;
    console.log(`Starting a new repair task from seeded SHA-256 ${digest(negative.bytes)}. ${feedback}`);
    const repaired = build(repairBase, `${task} ${feedback}`);
    assert.notEqual(repaired.id, initial.id);
    review(repairBase, repaired, repaired.bytes, 'ready');
    assert.deepEqual(check(project).bytes, baseline.bytes);
    assert.deepEqual(check(repairBase).bytes, negative.bytes);
    console.log('Mixed cycle passed. Both synthetic source projects are unchanged.');
  });
}

if (process.argv[1] && fs.existsSync(process.argv[1]) &&
    pathToFileURL(fs.realpathSync(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3 || process.argv[2] !== '--live') {
    console.error('Pass --live to send the synthetic mixed cycle to Copilot CLI and Copilot SDK.');
    process.exitCode = 1;
  } else {
    cycle({
      'copilot-cli': new URL('../copilot-cli/worker.mjs', import.meta.url),
      'copilot-sdk': new URL('../copilot-sdk/worker.mjs', import.meta.url),
    });
  }
}
