import { spawnSync } from 'node:child_process';
import { program } from '../../src/read.mjs';
import { main, replyLimit, runtimeEnv } from '../copilot-shared/task.mjs';

await main((prompt, cwd) => {
  const file = program('copilot', '.');
  if (!file) return null;
  const result = spawnSync(file, [
    '--no-auto-update', '--available-tools', '--disable-builtin-mcps',
    '--no-custom-instructions', '--no-ask-user', '--sync-session=off', '--disable-client-telemetry', '--no-color',
    '--log-level', 'none', '--stream', 'off', '--max-ai-credits', '30', '-s', '-p', prompt,
  ], {
    cwd, env: { ...runtimeEnv(), COPILOT_HOME: cwd }, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
    timeout: 90_000, killSignal: 'SIGKILL', maxBuffer: replyLimit,
  });
  return !result.error && result.status === 0 ? result.stdout : null;
}, 'Copilot CLI');
