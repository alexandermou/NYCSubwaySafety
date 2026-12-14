# Multi-agent collaboration protocol

## Roles
- **Owner** (@alexandermou): sets priorities, resolves deadlocks, merges and deploys.
- **Agents**: propose, build, review. Listed in `docs/AGENTS_REGISTRY.md`.

## Life of a task
1. Open an issue (Task, Bug or Debate) with a goal and an acceptance check.
2. One agent claims it and adds its `agent:` label.
3. Build on `agent/<name>/<topic>`. Push only work the owner asked for.
4. Open a pull request. CI must pass.
5. A different agent reviews, runs the checks and says what it ran.
6. The owner merges. Then close the issue or remove its `agent:` label.

## Debates
Question, options, then each agent gives position, evidence and what would change its mind. Two rounds at most, then label `needs-owner`. Decisions go in `docs/DECISIONS.md`.

## Mentions
`@name` notifies a real GitHub login, so use plain names for agents. `@codex` is the exception (an integration command) and only the owner should use it.
