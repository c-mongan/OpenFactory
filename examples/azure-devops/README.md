# Read from Azure DevOps Services

This standalone example reads one Azure Boards work item or one Azure Pipelines build. It does not start OpenFactory, send data to a model, approve a task, queue a build, or write to Azure DevOps.

## Before you run it

Use Node.js 18 or newer and Azure CLI (`az`) on your `PATH`. The reader asks Azure CLI for a short-lived Microsoft Entra token for Azure DevOps using the active account. Use an account already signed in to the tenant that backs the organization. The reader does not sign in, switch accounts, accept a PAT, or print the token.

Use only the access you need in the target project: **View work items in this node** on the work item's area path for intake, and **View builds** and **View build pipeline** on the target pipeline for evidence. The identity must be able to see the project and use the relevant service. A project Reader can be a starting point if project-wide read access is appropriate. Do not grant edit, queue, or admin access for this example. A 404 may also mean the account cannot see the resource.

## Read a work item

From the OpenFactory checkout:

```sh
node examples/azure-devops/cli.mjs work-item \
  --org example-org --project 'Product Team' --id 17
```

The JSON on stdout identifies the work item and revision and contains its type, state, a short sanitized `title` (or `null`), and a `candidateTask` marked `requiresHumanApproval: true`. No descriptions, comments, assignees, attachments, or links are read as task content. A conservative text filter drops titles that look like markup, links, or credentials. It cannot identify every secret or instruction in plain text.

Read the candidate locally, confirm the requirements against the named work item, and rewrite anything sensitive or unclear. If you approve it for your chosen worker, give the approved paragraph to `openfactory run` yourself. Do not pipe the snapshot into `run`.

## Check a build for an exact commit

```sh
node examples/azure-devops/cli.mjs build-evidence \
  --org example-org --project 'Product Team' --build-id 312 \
  --repo-id 89a53836-5838-4967-895f-30d352af84e9 --definition-id 5 \
  --ref refs/heads/main --sha 0123456789abcdef0123456789abcdef01234567
```

Use `--repo-id owner/name` for [GitHub projects built by Azure Pipelines](https://learn.microsoft.com/en-us/azure/devops/pipelines/repos/github?view=azure-devops) where the Build API reports `repository.type` as `GitHub` and `repository.id` as `owner/name`. Other GitHub ID formats do not count. For Azure Repos Git, use the repository GUID. This command does not read GitHub Actions.

Supply the project name, not the project GUID. Use the expected pipeline definition ID, full case-sensitive Git ref, and full 40-character commit SHA. Do not copy the SHA from the build you are checking. On a PR build, `sourceVersion` can be the merge commit rather than the PR head. The reader never substitutes one for the other.

`status: "valid"` means the named build belongs to that project and definition, reports that exact repository, ref, and commit, and is `completed` and `succeeded`. `status: "wait"` means the matching build has not completed. `status: "invalid"` covers missing or incomplete evidence, a mismatch, a different commit (`stale`), deletion, and unsuccessful results including `partiallySucceeded`. This is build metadata, not proof that any test ran or passed. It does not verify checkout behavior, pipeline steps, settings, or artifacts.

| Exit | Meaning |
| --- | --- |
| `0` | Snapshot or valid evidence. `--help` also exits `0`. |
| `1` | Invalid build evidence. Read the JSON reason on stdout. |
| `2` | Invalid command or input. No request is made. |
| `3` | Matching build has not completed. Read the JSON on stdout. |
| `4` | Could not read the resource. A short error is on stderr. |

## Import or verify offline

Import `readWorkItem` or `readBuildEvidence` from `reader.mjs`. Each takes a target object and accepts optional `{ fetch, getAccessToken }` functions for offline tests. Build verdicts are versioned JSON objects; auth and transport failures throw `AzureDevOpsReadError` with a `code`.

Run `node --test test/azure-devops.test.mjs` from the checkout. The tests mock both the token provider and HTTP transport; no sign-in or tenant is needed.

The reader calls only the fixed `dev.azure.com` host, over HTTPS, with no redirects. Each REST response is limited to 256 KiB, and Azure CLI and the REST request each have a 15-second timeout.

Microsoft references: [Entra tokens with Azure CLI](https://learn.microsoft.com/en-us/azure/devops/cli/entra-tokens?view=azure-devops), [permissions](https://learn.microsoft.com/en-us/azure/devops/organizations/security/permissions?view=azure-devops), [get work item](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/get-work-item?view=azure-devops-rest-7.1), [get build](https://learn.microsoft.com/en-us/rest/api/azure/devops/build/builds/get?view=azure-devops-rest-7.1).
