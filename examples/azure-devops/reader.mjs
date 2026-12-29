import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const resource = '499b84ac-1321-427f-aa17-267ca6975798';
const timeout = 15_000;
const maxBytes = 256 * 1024;
const titleField = 'System.Title';
const typeField = 'System.WorkItemType';
const stateField = 'System.State';
const projectField = 'System.TeamProject';

const messages = {
  input: 'Supply an explicit Azure DevOps organization, project and positive integer ID. Build evidence also needs a repository GUID or GitHub owner/name, definition ID, full ref and 40-character commit SHA.',
  auth: 'Could not get an Azure DevOps token from the active Azure CLI account.',
  unauthorized: 'Azure DevOps rejected the active Azure CLI account (401).',
  forbidden: 'The active Azure CLI account cannot read this resource (403).',
  missing: 'Azure DevOps did not return the resource (404). Check its ID and read permissions.',
  http: 'Azure DevOps did not return a complete successful response.',
  partial: 'Azure DevOps returned incomplete or malformed data.',
  network: 'The Azure DevOps request failed, timed out, or attempted a redirect.',
};

export class AzureDevOpsReadError extends Error {
  constructor(code) {
    super(messages[code]);
    this.name = 'AzureDevOpsReadError';
    this.code = code;
  }
}

function fail(code) {
  throw new AzureDevOpsReadError(code);
}

const matches = (value, pattern) => typeof value === 'string' && pattern.exec(value)?.[0] === value;
const positiveId = (value) => Number.isInteger(value) && value >= 1 && value <= 2_147_483_647;
const guid = (value) => matches(value, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
function repositoryType(id) {
  if (guid(id)) return 'TfsGit';
  if (matches(id, /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/i)) return 'GitHub';
  return null;
}
const commit = (value) => matches(value, /^[a-f0-9]{40}$/i) && !/^0+$/.test(value);
const same = (value, expected) => typeof value === 'string' && value.toLowerCase() === expected.toLowerCase();
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function gitRef(value) {
  return matches(value, /^refs\/(?:heads|tags|pull)\/[^\x00-\x20\x7f~^:?*[\]\\]+$/u) &&
    !value.includes('..') && !value.includes('@{') && !value.endsWith('.') &&
    value.split('/').every((part) => part && !part.startsWith('.') && !part.endsWith('.lock'));
}

async function azureCliToken() {
  const { stdout } = await runFile('az', [
    'account', 'get-access-token', '--resource', resource,
    '--query', 'accessToken', '--output', 'tsv', '--only-show-errors',
  ], { timeout, killSignal: 'SIGKILL', maxBuffer: 32 * 1024, windowsHide: true });
  return stdout.trim();
}

function apiUrl(org, project, route, id) {
  if (!matches(org, /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/i) ||
      !matches(project, /^[\p{L}\p{N}_](?:[\p{L}\p{M}\p{N}_. -]{0,62}[\p{L}\p{N}_-])?$/u) ||
      guid(project) || !positiveId(id)) fail('input');
  const url = new URL(`https://dev.azure.com/${org}/${encodeURIComponent(project)}/_apis/${route}/${id}`);
  url.searchParams.set('api-version', '7.1');
  return url;
}

async function readJson(response) {
  const type = response.headers.get('content-type') ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type) || !response.body ||
      Number(response.headers.get('content-length')) > maxBytes) fail('partial');
  const reader = response.body.getReader();
  let length = 0;
  let text = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) fail('partial');
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    fail('partial');
  } finally {
    reader.releaseLock();
  }
}

async function get(url, { fetch: fetchImpl = globalThis.fetch, getAccessToken = azureCliToken } = {}) {
  let token;
  try {
    token = await getAccessToken();
    if (!matches(token, /^[a-z0-9._~+/-]{1,32768}=*$/i) || token.length > 32768) fail('auth');
  } catch {
    fail('auth');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { accept: 'application/json', authorization: `Bearer ${token}` },
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (response.redirected || (response.status >= 300 && response.status < 400)) fail('network');
    if (response.status === 401) fail('unauthorized');
    if (response.status === 403) fail('forbidden');
    if (response.status === 404) fail('missing');
    if (response.status === 206 || response.headers.has('content-range') ||
        response.headers.has('x-ms-continuationtoken')) fail('partial');
    if (response.status !== 200) fail('http');
    return await readJson(response);
  } catch (error) {
    if (controller.signal.aborted) fail('network');
    if (error instanceof AzureDevOpsReadError) throw error;
    fail('network');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

function safeLabel(value, limit) {
  if (typeof value !== 'string' || value.length > 512) return null;
  const text = value.replace(/[ \t\r\n]+/g, ' ').trim();
  if (text.length > limit || !matches(text, /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ,!?()’-]*$/u) ||
      /\p{Default_Ignorable_Code_Point}/u.test(text) ||
      /[\p{L}\p{N}-]{25}|[\p{N}]{9}|(?:\p{L}\p{N}|\p{N}\p{L}){3}/u.test(text) ||
      /\b(?:bearer|basic|password|passwd|token|secret|credential|api[ -]?key|authorization|https?|www)\b/iu.test(text)) {
    return null;
  }
  return text;
}

/**
 * @param {{org: string, project: string, id: number}} target
 * @returns {Promise<{version: 1, kind: 'azure-devops-work-item', org: string, project: string, id: number, rev: number, type: string, state: string, title: string|null, candidateTask: string, requiresHumanApproval: true}>}
 */
export async function readWorkItem(target, dependencies) {
  const { org, project, id } = target ?? {};
  const url = apiUrl(org, project, 'wit/workitems', id);
  url.searchParams.set('fields', [projectField, typeField, stateField, titleField].join(','));
  const item = await get(url, dependencies);
  const fields = item?.fields;
  if (!object(item) || item.id !== id || !positiveId(item.rev) || !object(fields) ||
      !same(fields[projectField], project) || typeof fields[titleField] !== 'string' || !fields[titleField].trim()) fail('partial');
  const type = safeLabel(fields[typeField], 64);
  const state = safeLabel(fields[stateField], 64);
  if (!type || !state) fail('partial');
  const title = safeLabel(fields[titleField], 120);
  const candidateTask = `Address Azure DevOps work item #${id}${title ? ` (title: “${title}”)` : ''} after confirming the requirements. Verify the approved behavior with focused checks.`;
  return { version: 1, kind: 'azure-devops-work-item', org, project, id, rev: item.rev, type, state, title, candidateTask, requiresHumanApproval: true };
}

/** @typedef {{status: 'valid', evidence: {buildId: number, repositoryId: string, definitionId: number, ref: string, sha: string, buildStatus: 'completed', buildResult: 'succeeded'}} | {status: 'wait', reason: 'build-not-completed'} | {status: 'invalid', reason: 'missing'|'partial'|'mismatch'|'stale'|'deleted'|'build-not-succeeded'}} BuildVerdict */

const waiting = new Set(['notStarted', 'inProgress', 'cancelling', 'postponed']);
const unsuccessful = new Set(['failed', 'canceled', 'partiallySucceeded']);
const invalid = (reason) => ({ status: 'invalid', reason });

function buildVerdict(build, expected) {
  if (!object(build) || !positiveId(build.id) || !positiveId(build.definition?.id) ||
      !repositoryType(build.repository?.id) || typeof build.repository?.type !== 'string' ||
      typeof build.project?.name !== 'string' || !gitRef(build.sourceBranch) || !commit(build.sourceVersion) ||
      (build.deleted !== undefined && typeof build.deleted !== 'boolean')) return invalid('partial');
  if (build.id !== expected.buildId || !same(build.project.name, expected.project) ||
      build.definition.id !== expected.definitionId || build.repository.type !== repositoryType(expected.repositoryId) ||
      !same(build.repository.id, expected.repositoryId) || build.sourceBranch !== expected.ref) return invalid('mismatch');
  if (!same(build.sourceVersion, expected.sha)) return invalid('stale');
  if (build.deleted) return invalid('deleted');
  if (waiting.has(build.status) && (build.result == null || build.result === 'none')) {
    return { status: 'wait', reason: 'build-not-completed' };
  }
  if (build.status !== 'completed') return invalid('partial');
  if (unsuccessful.has(build.result)) return invalid('build-not-succeeded');
  if (build.result !== 'succeeded') return invalid('partial');
  return {
    status: 'valid',
    evidence: {
      buildId: expected.buildId, repositoryId: expected.repositoryId.toLowerCase(), definitionId: expected.definitionId,
      ref: expected.ref, sha: expected.sha.toLowerCase(), buildStatus: 'completed', buildResult: 'succeeded',
    },
  };
}

/**
 * @param {{org: string, project: string, buildId: number, repositoryId: string, definitionId: number, ref: string, sha: string}} target
 * @returns {Promise<{version: 1, kind: 'azure-devops-build-evidence', org: string, project: string} & BuildVerdict>}
 */
export async function readBuildEvidence(target, dependencies) {
  const { org, project, buildId, repositoryId, definitionId, ref, sha } = target ?? {};
  const url = apiUrl(org, project, 'build/builds', buildId);
  if (!repositoryType(repositoryId) || !positiveId(definitionId) || !gitRef(ref) || !commit(sha)) fail('input');
  let verdict;
  try {
    const build = await get(url, dependencies);
    verdict = buildVerdict(build, { project, buildId, repositoryId, definitionId, ref, sha });
  } catch (error) {
    if (!(error instanceof AzureDevOpsReadError) || !['missing', 'partial'].includes(error.code)) throw error;
    verdict = invalid(error.code);
  }
  return { version: 1, kind: 'azure-devops-build-evidence', org, project, ...verdict };
}
