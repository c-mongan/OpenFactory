# Try a Copilot SDK worker

This optional example needs Node.js 22.12 or newer and Git on macOS or
Linux. For live work, it needs an existing local GitHub Copilot sign-in that
the SDK runtime can use. It does not take a token or sign in on your behalf.

1. Install the pinned SDK in this example only. From the checkout root, run:

   ```sh
   npm ci --prefix examples/copilot-sdk --ignore-scripts
   ```

2. Run the offline tests. They use an SDK mock and do not require the install:

   ```sh
   node --test test/copilot-sdk.test.mjs
   ```

3. Check your organization's policy and usage allowance before a live test.
   The smoke test uses a synthetic two-file build and two reviews through
   OpenFactory. Each call has a 90-second timeout and a 30 AI credit ceiling.

   ```sh
   node examples/copilot-sdk/smoke.mjs --live
   ```

To configure your own worker, follow the [CLI worker configuration](../copilot-cli/README.md#choose-files).
Use the absolute path to `examples/copilot-sdk/worker.mjs` instead of the CLI
worker path. See [the shared file and review rules](../copilot-shared/README.md)
for the inputs sent to Copilot and the limits on changes.

The SDK starts in `empty` mode in a fresh subprocess, with an empty session
directory and no discovered configuration or tools. The worker rejects
permission requests and does not forward raw runtime output. The prompt
appears briefly in local process arguments. Use only public or synthetic
material that you have permission to share.
