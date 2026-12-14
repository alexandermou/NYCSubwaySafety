# NYC Subway Safety

**NYC Transit Safety Observatory** is the working title for an independent public dashboard, starting with the subway. Riders, journalists, researchers and public officials should be able to reproduce a trend and trace a case update to its source.

## Two ways to explore safety

1. **Official statistics.** Start with annual complaint counts from 2006 onward, reconcile totals, then compare equivalent periods. Add ridership-adjusted rates where coverage matches. Planned views include homicide and felony assault trends, a station map and filters for time, borough and offense.
2. **Verified cases.** Document selected homicides and serious assaults, including what happened and the subsequent court history. Keep news leads separate until a human verifies them. The archive is selective and never contributes to official counts.

The [public site](https://alexandermou.github.io/NYCSubwaySafety/) serves annual data and methods. The weekly refresh checks for new monthly reports. See [the project mission](docs/MISSION.md) for public accountability goals. Visualizations use D3 only.

## Source candidates

| Question | Starting point | Check before use |
|---|---|---|
| How many complaints were recorded? | NYPD [historic](https://data.cityofnewyork.us/d/qgea-i56i) and [year to date](https://data.cityofnewyork.us/d/5uac-w243) | Validate subway scope, paginate, deduplicate complaint IDs and reconcile against [transit reports](https://www.nyc.gov/site/nypd/stats/reports-analysis/transit-bus.page). |
| How much did people ride? | MTA [system daily](https://data.ny.gov/d/sayj-mze2), [complex monthly](https://data.ny.gov/d/ak4z-sape) and [complex hourly](https://data.ny.gov/d/5wq4-mkjj) | Verify coverage, station identifiers and what each ridership measure counts. |
| What happened after an incident? | Police statements, [New York courts](https://ww2.nycourts.gov/), prosecutors and independent local reporting | Cite dated evidence for each claim and mark unknown outcomes explicitly. |

## Reading a rate

Divide distinct reported crime complaints by passenger trips and multiply by 1,000,000. For example, 3 complaints across 750,000 trips gives 4 per million (synthetic example). Show the count alongside the rate. Combine counts and trips before dividing. Never average station rates.

[The calculator](tools/rates.py) expects complete totals with matching period, geography and transit system. Use a missing value for incomplete totals. Show “unavailable” for a missing input or zero trips. Publish source references, retrieval dates, methodology and dated corrections alongside results.

Agents should start with [AGENTS.md](AGENTS.md).
