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

## Station matching diagnostic

The Actions notice “Station screen” counts complaints across the reconciled
months, weighted by group size. Nonblank fields may contain placeholders.
Named excludes empty, (null), null, unknown, N/A, none and (none), ignoring
case. Point means numeric coordinates inside the broad bounding box used by
the pipeline, without verification of positional accuracy. Both requires
a name and a point. These fields do not establish where an incident occurred.

The strict match and failure reasons partition complaints in this order.
Check the point, name and borough, then count exact same-borough names
within 100 m by complex. Zero exact candidates is split into an exact
label farther away or a different label with or without a nearby stop.
Proximity and spelling diagnostics overlap those counts.

The normalized screen tests punctuation, common abbreviations and ordinal
suffixes. Consistent pairs require every eligible report for the same NYPD
label and borough to have one nearby complex, with a matching normalized
label, and to agree on its ID. This prioritizes aliases for review only.
Review repeated names, transfers and exceptions separately before accepting
any mapping. No raw labels or police coordinates appear in the notice.

## Station crosswalk (#9, PR #29)

`tools/crosswalk_screen.py` runs in Actions (`crosswalk.yml`) on PRs that change it or
`data/crosswalk_overrides.csv`, and writes `data/crosswalk_candidates.csv` for review.
Each police report location is assigned to the nearest same-borough MTA complex,
within 400 m, whose name matches the NYPD station name (order-insensitive segments,
expanded abbreviations, direction words kept, 30-character truncation allowed, most
specific match wins). Reviewed overrides replace or reject that set and carry a reason.
Locations 400-800 m from every allowed complex are held for review, and locations
within 5 m of being equally close to two allowed complexes are flagged; neither is
assigned. Status `all_matched` means every report of that name was assigned;
`most_matched` means at least 90%. The screen uses the same complete report months as
`station_feed.py`, and `stations.yml` refuses to publish if any month's system total
differs from `monthly.csv` by more than 1%. Held locations appear in the candidate sheet
as `review_400_800` or `equidistant` under `unassigned_reasons`, with the nearest allowed
complex in `unassigned_nearest_id`, so a reviewer can add an override.
Unmatched reports stay unknown, never zero. No police coordinates are written.
