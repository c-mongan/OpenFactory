export const timeout = 90_000;

function bound(operation, ms) {
  let timer;
  return Promise.race([
    Promise.resolve().then(operation),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('SDK deadline')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

export async function askSdk({ CopilotClient, RuntimeConnection }, prompt, cwd, { deadline = 80_000, cleanup = 1500 } = {}) {
  const client = new CopilotClient({
    mode: 'empty',
    runtime: RuntimeConnection.forInProcess({ baseDirectory: cwd }),
    github: { useLoggedInUser: true },
    observability: { logLevel: 'none' },
  });
  let session;
  let reply;
  let expired = false;
  let denied = false;
  try {
    reply = await bound(async () => {
      session = await client.createSession({
        workingDirectory: cwd,
        enableConfigDiscovery: false,
        tools: { availableTools: [] },
        mcp: { servers: {} },
        permissions: { onRequest() {
          denied = true;
          return { kind: 'reject' };
        } },
        execution: { limits: { maxAiCredits: 30 } },
      });
      if (expired || denied) return;
      return (await session.sendAndWait(prompt, deadline))?.data?.content;
    }, deadline);
  } catch {
    expired = true;
    if (session) await bound(() => session.abort(), cleanup).catch(() => {});
  }
  try {
    if ((await bound(() => client.stop(), cleanup)).length) throw new Error('SDK cleanup failed');
  } catch {
    await bound(() => client.forceStop(), cleanup).catch(() => {});
    return null;
  }
  return !denied && typeof reply === 'string' ? reply : null;
}
