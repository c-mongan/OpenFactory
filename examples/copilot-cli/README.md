# Try a one-file Copilot CLI worker

This optional example runs from an OpenFactory checkout on macOS or Linux.
It needs Node.js 18 or newer, Git, and a signed-in `copilot` on a trusted `PATH`
for live work. Tested with GitHub Copilot CLI 1.0.129.

**Use only public or synthetic material you have permission to share.**
The CLI sends the task, file name, and full original text to Copilot.
The reviewer also gets the full edited text. These inputs appear in process
arguments and may remain in local session history. The worker rejects keys
OpenFactory recognizes. That check cannot catch every secret.

## Run the example

From the checkout root, run the offline tests with a fake CLI:

```sh
node --test test/copilot-cli.test.mjs
```

For a live test, check your organization's policy and usage allowance first.
This makes two Copilot calls on success. Each has a 90-second timeout and a
30 AI credit ceiling, not a price estimate.

```sh
node examples/copilot-cli/smoke.mjs --live
```

The script creates a temporary Git project and a separate `OPENFACTORY_HOME`.
It shows `add(2, 3)` returning `-1`, checks the exact fix before loading it,
tests three sums, then asks a fresh reviewer. It checks that the reviewer
changed nothing and ends with `Verdict: ready`. It removes both temporary
folders. It does not change your worker list.

## Choose another file

Use a trusted test project. Put this `workers.json` in a new `OPENFACTORY_HOME`
outside the project. Use the absolute path to this checkout's worker in both
lists. Replace `hello.txt` in both lists with the same file name.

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

The target must be a committed, non-executable file in the project root.
Use a simple name like `hello.txt` with a `.txt`, `.md`, `.json`, `.js`, or
`.mjs` extension. Use nonblank UTF-8 text with LF line endings, up to 4096
bytes each for the task, original, and replacement. Keep the task to one
paragraph. Workflows with `Next:` or `Ask:` and session follow-ups do not work here.

Each role starts Copilot in an empty folder with no tools available. The builder
asks for a JSON array containing one string. The worker checks the format,
then writes that string to the chosen file in the clean task worktree. It
does not execute the result, run tests, or commit. Inspect the edit before use.
Only the single unstaged change against the starting commit can be reviewed.
The reviewer opens the file read-only. `Verdict: not ready` makes `run` exit
with status 1. A failed CLI call or malformed reply produces no handover.
