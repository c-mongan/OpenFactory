# Copilot worker file and review rules

The optional CLI and SDK adapters use the same file rules. List one to four
distinct file names before `{task}` in each worker role. Use the same list
for the builder and reviewer.

- Files must be committed, non-executable regular files in the project root.
  Use names like `hello.txt` with a `.txt`, `.md`, `.json`, `.js`, or `.mjs`
  extension. Symbolic links and hard links are not allowed.
- The task and each file version must be nonblank UTF-8 text with LF line
  endings and at most 4,096 bytes. Keep the task to one paragraph. The
  adapters do not handle workflows with `Next:` or `Ask:`, or resume sessions.
- Use only public or synthetic material you have permission to send to
  Copilot. The worker rejects recognized keys, but cannot find every secret.

By default the builder requires a clean task worktree. It sends the task
and each authorized file's original text. The mixed cycle's single repair
instead sends the rejected file's current text and host test feedback.
Copilot proposes a JSON array of objects
with `name` and `after` fields. For `.json` files, `after` can be a JSON
object or array instead of escaped text. The worker writes those values as
compact JSON and preserves the presence of a final newline. It checks every proposal before
writing any replacement. Unchanged files can be omitted. The worker does
not run the project's code, run tests, or commit. Inspect edits before use.

The reviewer accepts only unstaged changes to listed files. It sends the task
and both versions of every listed file to a new Copilot session. This lets it
check whether the builder missed a required edit. It opens files read-only and
accepts only `Verdict: ready` or `Verdict: not ready`. The second verdict
makes OpenFactory exit with status 1. A failed call or invalid reply produces
no handover.

## Run the mixed cycle

With the [Copilot CLI](../copilot-cli/README.md) installed and signed in
and the [SDK example](../copilot-sdk/README.md) installed, opt in from the
checkout root:

```sh
node examples/copilot-shared/cycle.mjs --live
```

This runs two Copilot CLI builds and two fresh Copilot SDK reviews on
one OpenFactory task and worktree. The fixture is a shop's synthetic shipping
policy. The host tests the fees below, at, and above the free-shipping
threshold by parsing JSON as data. It never executes worker output.

1. The starting policy fails the host test. The CLI builder changes it,
   and the new candidate must pass.
2. The harness replaces that candidate with a known off-by-one policy.
   This fault is not a worker edit. The host test must fail at 5,000 cents
   and the SDK reviewer must return `Verdict: not ready`.
3. Only after a successful `not ready` review, the harness runs `--on <id>`
   with the failed test result and the rejected file's SHA-256. This permits
   one repair in the temporary worker configuration. If the file changed
   since review, the worker stops before sending it to Copilot.
4. The repaired policy must pass all four cases. A fresh SDK reviewer
   checks it against the original commit and must return `Verdict: ready`
   without changing the tested bytes.

The terminal shows the test outcome, OpenFactory task and step IDs, and
candidate SHA-256 hashes. The harness stops on unexpected results and
removes its temporary project and run records. It sends only the
synthetic task and authorized fixture data through the adapters. It
does not push, publish, deploy, or create a schedule. The two existing
smoke commands still run individually with `--live`.

To check the cycle without credentials, run
`node --test test/copilot-cycle.test.mjs`. It uses fake workers with the
shared adapter and the real OpenFactory runner. It does not test live
Copilot availability or judgment.
