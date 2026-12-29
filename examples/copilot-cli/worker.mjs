import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { source, task } from './exercise.mjs';

const original = source('a - b');
const target = 'add.mjs';

function ask(prompt) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'of-copilot-'));
  try {
    const { HOME, PATH, LANG } = process.env;
    const result = spawnSync('copilot', [
      '--no-auto-update', '--available-tools', '--disable-builtin-mcps', '--no-custom-instructions',
      '--no-ask-user', '--sync-session=off', '--disable-client-telemetry', '--no-color',
      '--stream', 'off', '--max-ai-credits', '30', '-s', '-p', prompt,
    ], {
      cwd, env: { HOME, PATH, LANG }, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
      timeout: 90_000, killSignal: 'SIGKILL', maxBuffer: 8192,
    });
    if (result.error || result.status !== 0) return null;
    return result.stdout.replace(/\r?\n$/, '');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

function run(role, text, ...extra) {
  const review = role === 'reviewer';
  const header = review ? 'You are the reviewer,' : 'You are the builder.';
  const section = review ? 'The task was:' : 'The task:';
  const [, label, request] = text?.split('\n\n', 3) ?? [];
  if (extra.length || (!review && role !== 'builder') || !text?.startsWith(header) ||
      label !== section || request !== task || /^(Next|Ask):/m.test(text)) {
    return 'Use the standalone add.mjs exercise only.';
  }

  const files = fs.readdirSync('.');
  if (files.length !== 2 || !files.includes(target) || !fs.lstatSync('.git').isFile()) {
    return 'Expected the single-file exercise worktree.';
  }
  const { O_RDONLY, O_RDWR, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  if (!O_NOFOLLOW) return 'This exercise needs a system with O_NOFOLLOW.';
  const fd = fs.openSync(target, (review ? O_RDONLY : O_RDWR) | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size !== original.length) return 'Unexpected exercise file.';
    const current = fs.readFileSync(fd, 'utf8');
    const candidates = [source('a + b'), source('b + a')];
    if (review ? !candidates.includes(current) : current !== original) return 'Unexpected exercise contents.';

    const reply = ask(review
      ? `${task}\nReview this entire change to add.mjs:\n-${original}+${current}Reply with exactly one line: Verdict: ready or Verdict: not ready. No Markdown.`
      : `${task}\nCurrent add.mjs:\n${original}Return only the replacement expression after =>, with spaces between tokens. No semicolon or Markdown.`);
    if (reply === null) return 'Copilot CLI failed. Check the installed CLI and sign-in.';
    if (review) {
      if (!['Verdict: ready', 'Verdict: not ready'].includes(reply)) return 'Invalid review verdict.';
      console.log(reply);
    } else {
      const next = source(reply);
      if (!candidates.includes(next)) return 'Invalid replacement expression.';
      const before = Buffer.alloc(original.length);
      fs.readSync(fd, before, 0, before.length, 0);
      const now = fs.lstatSync(target);
      if (before.toString() !== original || now.ino !== stat.ino || now.dev !== stat.dev ||
          now.nlink !== 1 || now.size !== stat.size) return 'Exercise changed during the build.';
      if (fs.writeSync(fd, next, 0, 'utf8') !== next.length) return 'Incomplete exercise write.';
      console.log('Done: add.mjs now adds both arguments. Tests not run by the worker.');
    }
  } finally {
    fs.closeSync(fd);
  }
}

let error;
try {
  error = run(...process.argv.slice(2));
} catch (cause) {
  if (!cause.code) throw cause;
  error = 'Cannot access the exercise file or temporary directory.';
}
if (error) {
  console.error(error);
  process.exitCode = 1;
}
