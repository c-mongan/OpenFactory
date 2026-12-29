# How OpenFactory works

[Download the editable two-page Draw.io diagram](openfactory.drawio). Open it in diagrams.net and choose a page at the bottom.

![Project setup, roles, workflows, checks, limits, standard, metrics and the Find, Build, Check and Ship stations](openfactory.png)

The [software standard](../../STANDARD.md) describes what the audit looks for. [Setup and audit](../how-it-works.md) work on project files. The [runner](../run.md) starts a worker in a separate Git worktree. People decide whether to merge and deploy.

## A rejected change on one task

![The test introduces a shipping fee error. The SDK rejects it, the CLI repairs it, and the SDK verifies the repaired file.](copilot-repair.png)

The [mixed cycle](../../examples/copilot-shared/cycle.mjs) uses synthetic data. The test deliberately changes the free-shipping threshold to 5,001 cents. The CLI gets the failed check and resumes the same task. The [shared worker](../../examples/copilot-shared/task.mjs) compares the file with the rejected version before sending it to Copilot. The test verifies that review leaves the tested bytes unchanged.

The [CLI](../../examples/copilot-cli/README.md) and [SDK](../../examples/copilot-sdk/README.md) examples support standalone tasks. The [Azure DevOps reader](../../examples/azure-devops/README.md) is independent of the cycle.

## Artwork

The editable shapes follow the [OpenFactory conveyor illustration](../../assets/factory.webp) and the [six building blocks](../../README.md#what-an-ai-factory-is). The [GitHub](https://github.com/simple-icons/simple-icons/blob/develop/icons/github.svg) and [GitHub Copilot](https://github.com/simple-icons/simple-icons/blob/develop/icons/githubcopilot.svg) icons come from Simple Icons under [CC0 1.0](https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md). Trademarks belong to their respective owners.
