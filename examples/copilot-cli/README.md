# Try a Copilot CLI worker

This optional example runs from an OpenFactory checkout on macOS or Linux.
It needs Node.js 18 or newer, Git, and a signed-in `copilot` on a trusted `PATH`
for live work. Tested with GitHub Copilot CLI 1.0.129.

**Use only public or synthetic material you have permission to share.**
The builder sends the task, each chosen file name, and the full original
text to Copilot. The reviewer sends both versions of every listed file,
including unchanged files. The prompt appears in process arguments. The worker
rejects keys OpenFactory recognizes, but cannot catch every secret.

## Run the example

From the checkout root, run the offline tests with a fake CLI:

```sh
node --test test/copilot-cli.test.mjs
```

For a live test, check your organization's policy and usage allowance first.
This makes three Copilot calls on success. Each has a 90-second timeout and a
30 AI credit ceiling, not a price estimate.

```sh
node examples/copilot-cli/smoke.mjs --live
```

The script creates a temporary Git project and a separate `OPENFACTORY_HOME`.
The builder fixes a total across two synthetic text files. The script checks
both files exactly and verifies the total. A fresh reviewer accepts the fix,
and another rejects a deliberately wrong edit. The script checks that neither
review writes anything. It deletes the temporary project and home, and leaves
your worker list alone.

## Choose files

Use a trusted test project. Put this `workers.json` in a new `OPENFACTORY_HOME`
outside the project. Use the absolute path to this checkout's worker in both
lists. Put the same one to four file names before `{task}` in both lists.

```json
{
  "workers": [{
    "name": "copilot-text",
    "command": "node",
    "minutes": 2,
    "run": {
      "builder": ["/path/to/OpenFactory/examples/copilot-cli/worker.mjs", "builder", "hello.txt", "{task}"],
      "reviewer": ["/path/to/OpenFactory/examples/copilot-cli/worker.mjs", "reviewer", "hello.txt", "{task}"]
    }
  }]
}
```

From the test project's root, use the same home for both commands.
Replace `TASK_ID` with the ID printed by the first command.

```sh
export OPENFACTORY_HOME=/path/to/temporary-home
node /path/to/OpenFactory/src/cli.mjs run "Replace the greeting with Bonjour." --with copilot-text
node /path/to/OpenFactory/src/cli.mjs run --on TASK_ID --as reviewer --with copilot-text
```

Each role starts Copilot in a fresh empty folder with no tools available and
a temporary `COPILOT_HOME`. The worker uses the locally signed-in account,
without forwarding token environment variables.

See [the shared file and review rules](../copilot-shared/README.md).
This adapter does not require the [optional Copilot SDK](../copilot-sdk/README.md).
