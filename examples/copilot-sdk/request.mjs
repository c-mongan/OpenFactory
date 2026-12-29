import { askSdk } from './transport.mjs';
import { replyLimit } from '../copilot-shared/task.mjs';

try {
  const prompt = process.argv[2];
  const sdk = await import('@microsoft/copilot-sdk');
  const reply = await askSdk(sdk, prompt, process.cwd());
  if (typeof reply !== 'string' || Buffer.byteLength(reply) > replyLimit) process.exitCode = 1;
  else process.stdout.write(JSON.stringify(reply));
} catch {
  process.exitCode = 1;
}
