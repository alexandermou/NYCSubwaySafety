# Lessons and retry log

## Before declaring a task blocked

- Recheck the branch, source revision, running services and tool versions after resuming work. Retry a transient fetch before reporting an outage.
- Compare diverging copies against their common base. Review conflicts and rerun checks on the version you intend to publish.
- Distinguish a missing permission from a tool limitation. Respect access boundaries. Confirm the owner authorized publishing, and leave merging to the owner.
- State what a test proves. Check the result in the actual client when rendering, caching or storage matters. A cookie can travel with requests even if application code never uploads it.
- Preserve uncertainty when sources conflict. Seek independent evidence and identify any judgement that still needs human review.
- Limit debate to two rounds. Clear stale claims when work finishes.

## Recording a failed check

Append the date, task, sanitized request, model or tool, context, failed check and observed result. Classify the cause as a capability limit, an environment constraint, a verification gap or an unclear request. Include the workaround, lesson and next reproducible test.

Use `OPEN`, `WORKAROUND`, `PARKED`, `SOLVED` or `BY DESIGN`. Keep the history. When the model or tooling changes, retry open and parked items with clearer inputs and append dated results.
