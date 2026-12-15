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
- 2026-12-14 · Station explorer (#10) · Codex QA · When MTA entries lagged complaints by a month, every rate became unknown and the page still called December the latest month. Cause: verification gap, because the fixture had matching months. Fix: rates now anchor to the latest month in which at least half of the complexes have entries, and the page discloses the lag. Test with `make_explorer_fixture.py DIR --entries-lag 1`. `SOLVED`.
- 2026-12-14 · #9/#20 · Codex · Local proxy refused both portals. Read-only Actions checks reached NYPD and MTA. MTA sends whole entries as decimal strings and 496 station records had only 493 station IDs. Parse exact decimals and check GTFS stop keys separately from complex IDs. Recheck on each refresh. WORKAROUND.
- 2026-12-14 · #24 · Codex · The year-wide hourly MTA query failed. Monthly batches returned all 8,760 published time labels, including a label for the skipped spring hour. Validate the source grid and preserve its clock labels. Retry with each new annual extract. WORKAROUND.
- 2026-12-15 · Station data (#9, at a glance) · Claude · Murder complaints never match a station (0 since 2024-01) and only 4 rape complaints do. Their location fields are blank in the public NYPD data. Cause: source limit (privacy redaction). An offense breakdown built from station counts shows murder as 0. Workaround: take offense totals from system-wide data, or leave murder and rape out of station charts and say why. `WORKAROUND`.
- 2026-12-15 · Feeds (#32, #34) · Claude · A run that publishes to gh-pages can be cancelled when another workflow in the shared `refresh-` concurrency group starts (site.yml was cancelled once after #34 merged). Re-dispatch the cancelled workflow and check the gh-pages tree. `WORKAROUND`.
