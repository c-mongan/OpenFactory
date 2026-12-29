import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { main, replyLimit, runtimeEnv } from '../copilot-shared/task.mjs';
import { timeout } from './transport.mjs';

const script = fileURLToPath(new URL('./request.mjs', import.meta.url));

await main((prompt, cwd) => {
  const result = spawnSync(process.execPath, [script, prompt], {
    cwd, env: runtimeEnv(), stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8',
    timeout, killSignal: 'SIGKILL', maxBuffer: replyLimit * 6 + 2,
  });
  return !result.error && result.status === 0 ? JSON.parse(result.stdout) : null;
}, 'Copilot SDK');
