import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, project } from './helpers.mjs';
import { main } from '../examples/azure-devops/cli.mjs';
import { readBuildEvidence, readWorkItem } from '../examples/azure-devops/reader.mjs';

const repositoryId = '89a53836-5838-4967-895f-30d352af84e9';
const sha = '0123456789abcdef0123456789abcdef01234567';
const workTarget = { org: 'example-org', project: 'Product Team', id: 17 };
const buildTarget = {
  org: workTarget.org, project: workTarget.project, buildId: 312, repositoryId, definitionId: 5,
  ref: 'refs/heads/main', sha,
};
const item = {
  id: 17, rev: 8, fields: {
    'System.TeamProject': 'Product Team',
    'System.Title': 'Handle empty exports\n  consistently',
    'System.WorkItemType': 'User Story',
    'System.State': 'In Progress',
    'System.Description': '<b>Do not expose the description</b>',
    'System.AssignedTo': { displayName: 'Do not expose the assignee' },
  },
  _links: { html: { href: 'https://example.invalid/never-show' } },
};
const build = {
  id: 312, definition: { id: 5, name: 'CI' }, project: { name: 'Product Team' },
  repository: { id: repositoryId.toUpperCase(), type: 'TfsGit', url: 'https://example.invalid/ignored' },
  sourceBranch: buildTarget.ref, sourceVersion: sha, status: 'completed', result: 'succeeded',
  finishTime: '2026-01-20T00:00:00Z', deleted: false, logs: { url: 'https://example.invalid/not-evidence' },
};
const token = 'synthetic.test.authorization';
const reply = (body, init = {}) => new Response(JSON.stringify(body), {
  ...init, headers: { 'content-type': 'application/json; charset=utf-8', ...init.headers },
});
const mocked = (response, onRequest = () => {}) => ({
  getAccessToken: async () => token,
  fetch: async (url, options) => {
    onRequest(url, options);
    return response;
  },
});

test('reads only the explicit work item and emits a revisioned approval candidate', async () => {
  let requests = 0;
  const snapshot = await readWorkItem(workTarget, mocked(reply(item), (url, options) => {
    requests += 1;
    assert.equal(url.href, 'https://dev.azure.com/example-org/Product%20Team/_apis/wit/workitems/17?api-version=7.1&fields=System.TeamProject%2CSystem.WorkItemType%2CSystem.State%2CSystem.Title');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.authorization, `Bearer ${token}`);
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
  }));
  assert.equal(requests, 1);
  assert.deepEqual(snapshot, {
    version: 1, kind: 'azure-devops-work-item', org: 'example-org', project: 'Product Team', id: 17, rev: 8, type: 'User Story',
    state: 'In Progress', title: 'Handle empty exports consistently', requiresHumanApproval: true,
    candidateTask: 'Address Azure DevOps work item #17 (title: “Handle empty exports consistently”) after confirming the requirements. Verify the approved behavior with focused checks.',
  });
});

test('omits titles with markup, links, credential indicators, or invisible controls', async () => {
  for (const title of [
    '<script>bad</script>', '&lt;b&gt;markup', 'www.example.invalid', 'git+ssh://example.invalid',
    'external.example.invalid', 'Bearer synthetic-test-value', 'password is shortword',
    'Remove akskdkgjdmfdjskgmdksldhdbckflgnsjkaAP3J4', 'Handle\u202eexport',
  ]) {
    const snapshot = await readWorkItem(workTarget, mocked(reply({
      ...item, fields: { ...item.fields, 'System.Title': title },
    })));
    assert.equal(snapshot.title, null);
    assert.equal(snapshot.candidateTask, 'Address Azure DevOps work item #17 after confirming the requirements. Verify the approved behavior with focused checks.');
  }
});

test('does not trust the project URL alone or accept incomplete work item data', async () => {
  for (const changed of [
    { id: 18 }, { rev: '8' }, { fields: {} },
    { fields: { ...item.fields, 'System.TeamProject': 'Other Team' } },
    { fields: { ...item.fields, 'System.WorkItemType': 'https://example.invalid' } },
    { fields: { ...item.fields, 'System.State': undefined } },
    { fields: { ...item.fields, 'System.Title': null } },
  ]) {
    await assert.rejects(readWorkItem(workTarget, mocked(reply({ ...item, ...changed }))), { code: 'partial' });
  }
});

test('reads one Build API record and accepts only the exact completed successful commit', async () => {
  let requests = 0;
  const result = await readBuildEvidence(buildTarget, mocked(reply(build), (url, options) => {
    requests += 1;
    assert.equal(url.href, 'https://dev.azure.com/example-org/Product%20Team/_apis/build/builds/312?api-version=7.1');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
  }));
  assert.equal(requests, 1);
  assert.deepEqual(result, {
    version: 1, kind: 'azure-devops-build-evidence', org: 'example-org', project: 'Product Team', status: 'valid',
    evidence: {
      buildId: 312, repositoryId, definitionId: 5, ref: 'refs/heads/main', sha,
      buildStatus: 'completed', buildResult: 'succeeded',
    },
  });
});

test('GitHub pipeline evidence binds the provider, owner, repository and SHA', async () => {
  const target = { ...buildTarget, repositoryId: 'demo/notes' };
  const repository = { id: 'Demo/Notes', type: 'GitHub' };
  const check = (change) => readBuildEvidence(target, mocked(reply({ ...build, repository, ...change })));
  assert.equal((await check({})).evidence.repositoryId, 'demo/notes');
  assert.equal((await check({ repository: { ...repository, type: 'TfsGit' } })).status, 'invalid');
  assert.equal((await check({ repository: { ...repository, id: 'other/Notes' } })).status, 'invalid');
  assert.equal((await check({ sourceVersion: 'a'.repeat(40) })).reason, 'stale');
});

test('the CLI starts through a linked checkout', { skip: process.platform === 'win32' }, () => {
  const alias = path.join(project({}, { git: false }), 'checkout');
  fs.symlinkSync(ROOT, alias);
  const result = spawnSync(process.execPath, [path.join(alias, 'examples/azure-devops/cli.mjs'), '--help'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /build-evidence/);
});

test('importing the CLI from stdin does not resolve stdin as a filename', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-'], {
    cwd: ROOT, input: "import { main } from './examples/azure-devops/cli.mjs'; console.log(typeof main);", encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'function');
});

test('GitHub refs preserve punctuation and non-ASCII names without loosening the exact comparison', async () => {
  const target = { ...buildTarget, repositoryId: 'demo/notes', ref: 'refs/heads/fix/café+issue#123' };
  const record = { ...build, repository: { id: target.repositoryId, type: 'GitHub' }, sourceBranch: target.ref };
  assert.equal((await readBuildEvidence(target, mocked(reply(record)))).status, 'valid');
  assert.equal((await readBuildEvidence(target, mocked(reply({ ...record, sourceBranch: target.ref + '4' })))).reason, 'mismatch');
});

test('classifies mismatched, stale, partial, deleted, unsuccessful and waiting builds', async () => {
  for (const [changed, status, reason] of [
    [{ id: 313 }, 'invalid', 'mismatch'],
    [{ project: { name: 'Other Team' } }, 'invalid', 'mismatch'],
    [{ repository: { ...build.repository, id: 'ab2a4828-8db6-4b04-8fdb-322439ae2429' } }, 'invalid', 'mismatch'],
    [{ repository: { ...build.repository, type: 'GitHub' } }, 'invalid', 'mismatch'],
    [{ definition: { id: 6 } }, 'invalid', 'mismatch'],
    [{ sourceBranch: 'refs/heads/Main' }, 'invalid', 'mismatch'],
    [{ sourceVersion: '1'.repeat(40) }, 'invalid', 'stale'],
    [{ sourceVersion: sha.slice(0, 12) }, 'invalid', 'partial'],
    [{ definition: null }, 'invalid', 'partial'],
    [{ status: 'completed', result: 'none' }, 'invalid', 'partial'],
    [{ status: 'inProgress', result: 'succeeded' }, 'invalid', 'partial'],
    [{ status: 'unknown' }, 'invalid', 'partial'],
    [{ deleted: true }, 'invalid', 'deleted'],
    [{ result: 'partiallySucceeded' }, 'invalid', 'build-not-succeeded'],
    [{ result: 'failed' }, 'invalid', 'build-not-succeeded'],
    [{ result: 'canceled' }, 'invalid', 'build-not-succeeded'],
    [{ status: 'inProgress', result: 'none' }, 'wait', 'build-not-completed'],
    [{ status: 'notStarted', result: undefined }, 'wait', 'build-not-completed'],
  ]) {
    assert.deepEqual(await readBuildEvidence(buildTarget, mocked(reply({ ...build, ...changed }))), {
      version: 1, kind: 'azure-devops-build-evidence', org: 'example-org', project: 'Product Team', status, reason,
    }, JSON.stringify(changed));
  }
});

test('rejects invalid targets before consulting credentials or fetch', async () => {
  let calls = 0;
  const dependencies = { getAccessToken: () => { calls += 1; }, fetch: () => { calls += 1; } };
  for (const changed of [
    { org: 'evil.example' }, { org: 'team@evil.example' }, { project: '..' },
    { project: 'project/_apis' }, { project: 'project%2fother' }, { org: 'example-org\n' },
    { id: 0 }, { id: 17.1 }, { id: 2147483648 },
  ]) {
    await assert.rejects(readWorkItem({ ...workTarget, ...changed }, dependencies), { code: 'input' });
  }
  for (const changed of [
    { repositoryId: 'repo' }, { definitionId: '5' }, { ref: 'main' }, { ref: 'refs/heads/a/../b' },
    { ref: 'refs/heads/a.lock' }, { ref: 'refs/heads/a//b' }, { sha: 'abcd' }, { sha: '0'.repeat(40) },
    ...['a:b', 'a b', 'a@{b', 'a~', 'a^', 'a*', 'a?', 'a[b', 'a\\b', 'a\n'].map(name => ({ ref: `refs/heads/${name}` })),
  ]) {
    await assert.rejects(readBuildEvidence({ ...buildTarget, ...changed }, dependencies), { code: 'input' });
  }
  assert.equal(calls, 0);
});

test('permission errors are typed and never disclose response or credential errors', async () => {
  for (const [status, code] of [[401, 'unauthorized'], [403, 'forbidden'], [404, 'missing'], [429, 'http']]) {
    for (const [read, target] of [[readWorkItem, workTarget], [readBuildEvidence, buildTarget]]) {
      if (read === readBuildEvidence && status === 404) continue;
      await assert.rejects(read(target, mocked(reply({ message: token }, { status }))), (error) => {
        assert.equal(error.code, code);
        assert.ok(!String(error).includes(token));
        assert.equal(error.cause, undefined);
        return true;
      });
    }
  }
  for (const getAccessToken of [() => { throw Error(token); }, () => `${token}\nMalicious: header`]) {
    await assert.rejects(readWorkItem(workTarget, {
      fetch: () => assert.fail('must not call fetch'), getAccessToken,
    }), { code: 'auth', message: 'Could not get an Azure DevOps token from the active Azure CLI account.' });
  }
  await assert.rejects(readWorkItem(workTarget, {
    getAccessToken: async () => token, fetch: () => { throw Error(token); },
  }), { code: 'network', message: 'The Azure DevOps request failed, timed out, or attempted a redirect.' });
});

test('rejects missing, partial, non-JSON, oversized, and redirected responses', async () => {
  for (const response of [
    reply(build, { status: 206 }),
    reply(build, { headers: { 'content-range': 'bytes 0-20/500' } }),
    reply(build, { headers: { 'x-ms-continuationtoken': 'page-2' } }),
    reply(build, { headers: { 'content-length': String(300_000) } }),
    reply({ ...build, ignored: 'x'.repeat(300_000) }),
    new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }),
    new Response('{"id":312,', { headers: { 'content-type': 'application/json' } }),
  ]) {
    assert.deepEqual(await readBuildEvidence(buildTarget, mocked(response)), {
      version: 1, kind: 'azure-devops-build-evidence', org: 'example-org', project: 'Product Team',
      status: 'invalid', reason: 'partial',
    });
  }
  assert.equal((await readBuildEvidence(buildTarget, mocked(reply({}, { status: 404 })))).reason, 'missing');
  await assert.rejects(readWorkItem(workTarget, mocked(Response.redirect('https://example.invalid/'))), { code: 'network' });
});

const buildArgs = ['build-evidence', '--org', 'example-org', '--project', 'Product Team', '--build-id', '312',
  '--repo-id', repositoryId, '--definition-id', '5', '--ref', buildTarget.ref, '--sha', sha];
const workArgs = ['work-item', '--org', 'example-org', '--project', 'Product Team', '--id', '17'];

test('CLI exit codes distinguish snapshots, valid, invalid, usage, wait and request errors', async () => {
  for (const [args, response, code, status] of [
    [workArgs, reply(item), 0, 'azure-devops-work-item'],
    [buildArgs, reply(build), 0, 'valid'],
    [buildArgs, reply({ ...build, sourceVersion: '1'.repeat(40) }), 1, 'invalid'],
    [buildArgs, reply({}, { status: 404 }), 1, 'invalid'],
    [buildArgs, reply({ ...build, status: 'inProgress', result: 'none' }), 3, 'wait'],
    [buildArgs, reply({ message: token }, { status: 403 }), 4],
    [workArgs, reply({}, { status: 404 }), 4],
    [['work-item', '--org', 'example-org', '--project', 'Product Team', '--id', '1e4'], null, 2],
    [buildArgs.slice(0, -2), null, 2],
  ]) {
    let out = '';
    let err = '';
    const dependencies = response ? mocked(response) : { getAccessToken: () => assert.fail('unexpected auth') };
    assert.equal(await main(args, {
      ...dependencies, stdout: { write: (text) => { out += text; } }, stderr: { write: (text) => { err += text; } },
    }), code);
    if (status) {
      const result = JSON.parse(out);
      assert.equal(result.status ?? result.kind, status);
      assert.equal(err, '');
    } else {
      assert.equal(out, '');
      assert.ok(err.length > 0);
      assert.ok(!err.includes(token));
    }
  }
});
