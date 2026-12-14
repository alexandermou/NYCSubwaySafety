# When reported incidents began

The 2025 snapshot uses [NYPD Complaint Data Historic](https://data.cityofnewyork.us/d/qgea-i56i)
under [NYC terms](https://www.nyc.gov/home/terms-of-use.page) and
[MTA hourly subway ridership](https://data.ny.gov/d/5wq4-mkjj) under
[Open NY terms](https://data.ny.gov/download/77gx-ii52/application%2Fpdf).
Retrieved December 14, 2026. This is the latest full calendar year in the
historic complaint extract. Reports filed later in the current-year file
are outside this snapshot. Revisit when the historic file is revised.

Count distinct NYPD complaint numbers for N.Y. TRANSIT POLICE jurisdiction
by occurrence start date and time (cmplnt_fr_dt and cmplnt_fr_tm), local
New York clock time. A start can be estimated, rounded, or the earliest
possible time in an interval. No inference about discovery or reporting time.
No complaint numbers, exact dates, individual timestamps or locations are
exported. This series differs from official annual and report-month totals.
The jurisdiction filter is a proxy for subway incidents.

- time_patterns.csv has one row per offense, ISO weekday (Monday 1) and
  hour (0 through 23). Count each report once. Unknown times are omitted
  here but included in month_patterns.csv and counted in patterns_meta.json.
- major_felony pools NYPD codes 101, 104, 105, 106, 107, 109 and 110.
  Robbery, felony assault and grand larceny are overlapping subsets. Keep
  theft of services (343) separate. Enforcement affects this measure.
- Screen 00 and 12 for rounding by flagging an hour with at least ten
  complaints and more than both neighboring hours combined. Passing this
  heuristic cannot rule out rounding.
- Sum both counts and entries over the same bins before dividing and
  multiplying by one million. Omit rates below 20 complaints or when
  matching entries are unavailable. Do not average rates. Entries measure
  system usage, not time spent in transit or the number of potential victims.
  Monthly counts also reflect month length. One year cannot establish
  recurring seasonality. Use grids only for offenses with at least 500
  complaints. Avoid ranking small differences as safety differences.

Rebuild in an empty directory with `python3 -IB tools/time_refresh.py DIR`.
Review the fixed-year files together before replacing the site snapshot.

MTA provides 8,760 distinct hourly labels for 2025, including the spring
clock-change day. Use the published labels without shifting or duplicating
them. The repeated fall hour cannot be distinguished. These are aggregate
clock-time comparisons, not elapsed-hour exposure measures. Ridership sums
to 1,279,478,475, about 0.19% below the separately published annual total
of 1,281,883,362. Do not rescale bins to force agreement.

## What stood out in 2025

| Major felony complaints | Count | Subway entries | Complaints per million entries |
|---|---:|---:|---:|
| 2–3 a.m. | 128 | 2,847,574 | 44.95 |
| 3–4 a.m. | 119 | 2,710,409 | 43.90 |
| 4–5 p.m. | 121 | 104,944,784 | 1.15 |
| Saturday | 368 | 139,630,999 | 2.64 |
| Sunday | 336 | 110,436,652 | 3.04 |
| March | 215 | 107,861,405 | 1.99 |

Grand larceny accounted for 78 of the 128 complaints starting in the
2 a.m. hour. Robbery and felony assault had their largest counts in the
3 p.m. hour (29 and 46). Do not infer a meaningful difference between
adjacent hours from a small rate difference.
