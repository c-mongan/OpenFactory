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

The builder starts from the clean task worktree. It sends the task and each
authorized file's original text. Copilot proposes a JSON array of objects
with `name` and `after` fields. The worker checks every proposal before
writing any replacement. Unchanged files can be omitted. The worker does
not run the project's code, run tests, or commit. Inspect edits before use.

The reviewer accepts only unstaged changes to listed files. It sends the task
and both versions of every listed file to a new Copilot session. This lets it
check whether the builder missed a required edit. It opens files read-only and
accepts only `Verdict: ready` or `Verdict: not ready`. The second verdict
makes OpenFactory exit with status 1. A failed call or invalid reply produces
no handover.
