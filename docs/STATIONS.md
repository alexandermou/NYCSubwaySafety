# Station matching review (#9)

Run `python3 -I tools/stations.py INPUT NEW_OUTPUT RADIUS_METRES` outside the
published site. This is an offline review tool. No official extracts have been
verified here. The synthetic test radius is for testing only.

Prepare four UTF-8 CSVs in INPUT. Keep intermediate groups private.

- monthly.csv is the complete, contiguous output of tools/refresh.py.
- groups.csv has month,offense,borough,name,lat,lon,complaints. Use the same
  NYPD snapshot per month as refresh.py (qgea-i56i before 5uac-w243 on
  overlap), Transit Police filter and report dates. Group distinct complaints
  by month, offense, borough, police station name and coordinates. Preserve
  missing locations as blanks. Map codes 101/104/105/106/107/109/110 to
  murder/rape/robbery/felony_assault/burglary/grand_larceny/grand_larceny_auto.
  Verify each complaint contributes to exactly one group upstream.
- complexes.csv has complex_id,name,borough,lat,lon,routes. Supply one
  reviewed MTA complex per row with space-separated routes and consistent
  borough names. Verify active dates and route changes over the study period.
- entries.csv has month,complex_id,entries. Sum MTA subway ridership
  (ak4z-sape where covered) by complex and local calendar month only after
  verifying full coverage. Omit incomplete observations or leave entries blank.

Only case and whitespace are normalized. Exactly one same-name, same-borough
complex must be within the supplied radius. Review unmatched reason counts
printed by the command, repeated names, transfer complexes and sensitivity
to radius before choosing a threshold. No nearest-only or fuzzy assignments.
Output zeros count **matched reports only**. They cannot establish absence of
incidents. Monthly reconciliation cannot detect offsetting source errors.

Before publication record source URLs, retrieval dates, terms, route vintage,
coverage and reviewed matching decisions. Check for inactive stations and
sparse identifying combinations, and withhold outputs pending privacy review.
No incident or legal status can be derived from these files.
