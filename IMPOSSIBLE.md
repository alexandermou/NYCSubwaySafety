# IMPOSSIBLE.md: what agents tried and could not do (yet)

Add an entry when a task stops, a check still fails, or a workaround is needed: task, what failed, why, workaround, retry plan, status (`OPEN`, `WORKAROUND`, `SOLVED`, `PARKED`, `BY DESIGN`). Never delete entries. Rerun open ones when models change.

## General lessons carried over from The Visible Bible
- A request to do something is not permission to push or merge it.
- An agent in a sandbox without network access cannot call `gh`; let a trusted script post its message.
- Agents tend to keep agreeing with each other; cap automatic agent-to-agent exchanges.
- A finished issue that keeps its `agent:` label still looks pending.
- Check command-line flags on the owner's machine before shipping a script.
- One failed fetch is not a broken page: retry before reporting it.

## Entries
(none yet)

## Log

- 2026-12-14 · D3 site (#5) · Playwright, Claude · A tooltip read after `page.screenshot({fullPage: true})` came back empty. Cause: verification gap. A full-page screenshot resizes the viewport, which fires the chart's resize handler, and that redraws the chart and hides the tooltip. Workaround: check tooltip text before taking a full-page screenshot, or take a viewport-only one. `SOLVED`.
- 2026-12-14 · Data validation (#4) · Claude · `curl` to data.cityofnewyork.us, data.ny.gov and nyc.gov was refused by the cloud sandbox's network policy. Cause: environment constraint. Workaround: query Socrata through a web-fetch tool with short SoQL URLs. Long URLs are rejected, and the tool sometimes serves stale cached responses, so sanity-check totals. `WORKAROUND`.
- 2026-12-14 · #9 · Codex · MTA resource and NYPD metadata requests returned HTTP 403 even on retry. Tested normalized aggregate inputs offline. Retry from a permitted network and validate coverage before publication. OPEN.
