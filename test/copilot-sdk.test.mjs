import './tmp.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CLI, ROOT, commit, project } from './helpers.mjs';
import { askSdk } from '../examples/copilot-sdk/transport.mjs';

const cwd = '/empty-synthetic-cwd';
const prompt = 'Synthetic task';
const response = { data: { content: 'Verdict: ready' } };
const pending = () => new Promise(() => {});

function runtime({ create, send, abort, stop = () => [], forceStop } = {}) {
  const calls = [];
  function record(name, action) {
    return (...args) => {
      calls.push([name, ...args]);
      return action?.(...args);
    };
  }
  const session = {
    sendAndWait: record('send', send ?? (() => response)),
    abort: record('abort', abort),
  };
  const sdk = {
    RuntimeConnection: { forInProcess: record('runtime', options => ({ kind: 'inprocess', ...options })) },
    CopilotClient: class {
      constructor(options) { calls.push(['client', options]); }
      createSession = record('create', create ?? (() => session));
      stop = record('stop', stop);
      forceStop = record('forceStop', forceStop);
    },
  };
  return { sdk, calls, session };
}

test('SDK uses a fresh empty session with no tools or discovery and denies permission requests', async () => {
  const { sdk, calls } = runtime();
  for (let i = 0; i < 2; i++) assert.equal(await askSdk(sdk, prompt, cwd), 'Verdict: ready');
  const expected = ['runtime', 'client', 'create', 'send', 'stop'];
  assert.deepEqual(calls.map(([name]) => name), [...expected, ...expected]);
  assert.deepEqual(calls[1][1], {
    mode: 'empty',
    runtime: { kind: 'inprocess', baseDirectory: cwd },
    github: { useLoggedInUser: true },
    observability: { logLevel: 'none' },
  });
  const options = calls[2][1];
  assert.equal(options.workingDirectory, cwd);
  assert.equal(options.enableConfigDiscovery, false);
  assert.deepEqual(options.tools.availableTools, []);
  assert.deepEqual(options.mcp.servers, {});
  assert.deepEqual(options.permissions.onRequest({ kind: 'shell' }), { kind: 'reject' });
  assert.equal(calls[3][1], prompt);
});

test('a denied permission cannot be followed by a successful verdict', async () => {
  const { sdk, session } = runtime({ create: options => {
    options.permissions.onRequest({ kind: 'shell' });
    return session;
  } });
  assert.equal(await askSdk(sdk, prompt, cwd), null);
});

test('SDK send errors give no reply and abort the session before stopping the client', async () => {
  const { sdk, calls } = runtime({ send: () => { throw new Error('not for worker logs'); } });
  assert.equal(await askSdk(sdk, prompt, cwd), null);
  assert.deepEqual(calls.slice(-2).map(([name]) => name), ['abort', 'stop']);
});

test('SDK timeouts bound nonresponsive send, abort, stop, and force-stop', async () => {
  const { sdk, calls } = runtime({ send: pending, abort: pending, stop: pending, forceStop: pending });
  assert.equal(await askSdk(sdk, prompt, cwd, { deadline: 20, cleanup: 10 }), null);
  assert.deepEqual(calls.map(([name]) => name), ['runtime', 'client', 'create', 'send', 'abort', 'stop', 'forceStop']);
});

test('SDK never sends after session creation misses the deadline', async () => {
  let finishCreate;
  const { sdk, calls, session } = runtime({ create: () => new Promise(resolve => { finishCreate = resolve; }) });
  assert.equal(await askSdk(sdk, prompt, cwd, { deadline: 20 }), null);
  finishCreate(session);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(([name]) => name), ['runtime', 'client', 'create', 'stop']);
});

test('SDK discards a reply if graceful shutdown reports an error', async () => {
  const { sdk, calls } = runtime({ stop: () => [new Error('not for worker logs')] });
  assert.equal(await askSdk(sdk, prompt, cwd), null);
  assert.deepEqual(calls.slice(-2).map(([name]) => name), ['stop', 'forceStop']);
});

test('OpenFactory SDK worker isolates runtime output and leaves a failed build untouched', {
  skip: process.platform === 'win32',
}, () => {
  const deploy = project({}, { git: false });
  const entry = 'examples/copilot-sdk/worker.mjs';
  for (const file of [entry, 'examples/copilot-sdk/request.mjs', 'examples/copilot-sdk/transport.mjs',
    'examples/copilot-shared/task.mjs', 'src/keys.mjs', 'src/read.mjs']) {
    const copy = path.join(deploy, file);
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), copy);
  }
  const mock = path.join(deploy, 'examples/copilot-sdk/node_modules/@microsoft/copilot-sdk');
  fs.mkdirSync(mock, { recursive: true });
  fs.writeFileSync(path.join(mock, 'package.json'), JSON.stringify({ type: 'module', exports: './index.js' }));
  fs.writeFileSync(path.join(mock, 'index.js'), `
    import fs from 'node:fs';
    export const RuntimeConnection = { forInProcess: options => options };
    export class CopilotClient {
      createSession() {
        if (process.env.PRIVATE_MARKER || fs.readdirSync('.').length) throw new Error('Runtime was not isolated');
        return {
          sendAndWait: prompt => {
            console.error('private runtime diagnostics');
            const { task, files } = JSON.parse(prompt.split('\\n').at(-1));
            if (task === 'Make the SDK fail.') throw new Error('private API error');
            const content = files[0].after ? 'Verdict: ready' :
              JSON.stringify(files.map(({ name }) => ({ name, after: 'fixed\\n' })));
            return { data: { content } };
          },
          abort() {},
        };
      }
      stop() { return []; }
    }
  `);
  const dir = commit(project({ 'one.txt': 'one\n', 'two.txt': 'two\n' }));
  const home = project({}, { git: false });
  const forRole = role => [path.join(deploy, entry), role, 'one.txt', 'two.txt', '{task}'];
  fs.writeFileSync(path.join(home, 'workers.json'), JSON.stringify({ workers: [{
    name: 'sdk-mock', command: process.execPath, run: { builder: forRole('builder'), reviewer: forRole('reviewer') },
  }] }));
  const env = { ...process.env, PRIVATE_MARKER: 'private', OPENFACTORY_HOME: home };
  const run = (status, ...args) => {
    const result = spawnSync(process.execPath, [CLI, 'run', ...args, '--with', 'sdk-mock'], {
      cwd: dir, env, encoding: 'utf8', timeout: 15_000,
    });
    assert.equal(result.status, status, result.stdout + result.stderr);
  };
  const runs = path.join(home, 'runs');
  const find = task => fs.readdirSync(runs).find(id => id.includes(task));
  const read = (id, file) => fs.readFileSync(path.join(runs, id, file), 'utf8');
  run(0, 'Fix both files.');
  const success = find('fix-both-files');
  for (const name of ['one.txt', 'two.txt']) assert.equal(read(success, `work/${name}`), 'fixed\n');
  run(0, '--on', success, '--as', 'reviewer');
  assert.equal(read(success, '2.md'), 'Verdict: ready\n');
  assert.equal(JSON.parse(read(success, '2.json')).changed, false);
  for (const step of [1, 2]) assert.equal(read(success, `${step}.log`), '');

  run(1, 'Make the SDK fail.');
  const failed = find('make-the-sdk-fail');
  assert.equal(read(failed, 'work/one.txt'), 'one\n');
  assert.equal(read(failed, 'work/two.txt'), 'two\n');
  assert.equal(read(failed, '1.md'), '');
  assert.match(read(failed, '1.log'), /^Copilot SDK failed/);
  assert.doesNotMatch(read(failed, '1.log'), /private/);
});
