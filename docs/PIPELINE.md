# Subway data checks

After owner merge, Subway data runs Mondays at 12:17 UTC or manually from
Actions → Subway data → Run workflow on main. PR runs read the public APIs
without writing to Pages or opening alerts. No additional API keys are used.

The existing Pages job versions the following files together on gh-pages.
Git history retains prior snapshots. No changes go to main.

- monthly.csv counts distinct Transit Police major-felony complaint numbers
  by report month since January 2024. Historic wins on overlap. Only months
  ending by the source's latest report date and before today qualify.
- mta_stops.csv records current GTFS stops, complex IDs and daytime routes.
  These routes cannot establish historical service.
- station_entries.csv preserves MTA monthly ridership by complex. Missing
  pairs are unknown. An explicit zero cannot support a rate.
- matching_audit.csv is a diagnostic, **not a reviewed crosswalk**. Match a
  normalized station name and borough to exactly one complex with a stop
  within 100 metres, counting transfers once. This provisional radius is
  for screening. The with_entries column counts matched reports with
  positive ridership at the same complex that month. Each month's grouped
  counts must equal its independent system total. No police location groups,
  complaint IDs, station complaints or rates are published. Review the
  crosswalk, historical coverage and disclosure risk before enabling #10.
- freshness.json records UTC check times, source update times and separate
  latest months. no_change compares monthly complaint CSV content. MTA
  revisions are possible even when complaints are unchanged.

On a rejected check, only failure metadata may be committed. A runner,
Git or Pages outage can also prevent status updates. The monitor opens
or updates a tracking issue after a production failure, including exhausted
request retries. Inspect the linked run, correct the cause, rerun on main
and verify Pages against gh-pages before closing. No PR failure sends alerts.

## Sources

Checked 2026-12-14. Each run records its own retrieval time in freshness.json.

- NYPD [historic](https://data.cityofnewyork.us/d/qgea-i56i) and
  [current](https://data.cityofnewyork.us/d/5uac-w243) complaint data,
  [NYC Open Data terms](https://www.nyc.gov/home/terms-of-use.page).
- MTA [stations](https://data.ny.gov/d/39hk-dx4f) and
  [monthly ridership](https://data.ny.gov/d/ak4z-sape),
  [Open NY terms](https://data.ny.gov/download/77gx-ii52/application%2Fpdf).
