import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { AzureDevOpsReadError, readBuildEvidence, readWorkItem } from './reader.mjs';

const usage = `Usage:
  node examples/azure-devops/cli.mjs work-item --org ORG --project PROJECT --id ID
  node examples/azure-devops/cli.mjs build-evidence --org ORG --project PROJECT --build-id ID --repo-id GUID_OR_OWNER/NAME --definition-id ID --ref REF --sha SHA
`;

const flags = {
  'work-item': { '--org': 'org', '--project': 'project', '--id': 'id' },
  'build-evidence': {
    '--org': 'org', '--project': 'project', '--build-id': 'buildId', '--repo-id': 'repositoryId',
    '--definition-id': 'definitionId', '--ref': 'ref', '--sha': 'sha',
  },
};
const ids = new Set(['id', 'buildId', 'definitionId']);
const exits = { valid: 0, invalid: 1, wait: 3 };

function parse(command, args) {
  if (!Object.hasOwn(flags, command)) return null;
  const keys = flags[command];
  if (args.length !== Object.keys(keys).length * 2) return null;
  const target = {};
  for (let i = 0; i < args.length; i += 2) {
    const [flag, value] = [args[i], args[i + 1]];
    if (!Object.hasOwn(keys, flag) || Object.hasOwn(target, keys[flag]) || !value || value.startsWith('--')) return null;
    const key = keys[flag];
    if (ids.has(key) && !/^[1-9][0-9]{0,9}$/.test(value)) return null;
    target[key] = ids.has(key) ? Number(value) : value;
  }
  return target;
}

export async function main(argv, { stdout = process.stdout, stderr = process.stderr, ...dependencies } = {}) {
  const [command, ...args] = argv;
  if (command === '--help' && !args.length) {
    stdout.write(usage);
    return 0;
  }
  const target = parse(command, args);
  if (!target) {
    stderr.write(usage);
    return 2;
  }
  try {
    const result = await (command === 'work-item' ? readWorkItem : readBuildEvidence)(target, dependencies);
    stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return command === 'work-item' ? 0 : exits[result.status];
  } catch (error) {
    if (error instanceof AzureDevOpsReadError) {
      stderr.write(`${error.message}\n`);
      return error.code === 'input' ? 2 : 4;
    }
    stderr.write('The Azure DevOps reader failed.\n');
    return 4;
  }
}

if (process.argv[1] && process.argv[1] !== '-' && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
