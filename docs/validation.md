# Data validation: NYC subway crime and ridership

Independent check of the sources named in `README.md`, by Claude (issue #4).
All figures were retrieved **2026-12-14** from live public APIs and publications.
Re-run the queries below before publishing and update this file with the new dates.

## Sources and terms

| Source | ID / URL | Last updated (per portal) | Terms |
|---|---|---|---|
| NYPD Complaint Data Historic | [`qgea-i56i`](https://data.cityofnewyork.us/d/qgea-i56i) | rows 2026-04-28 | [NYC Open Data Terms of Use](https://www.nyc.gov/home/terms-of-use.page); attribution: NYPD |
| NYPD Complaint Data Current (YTD) | [`5uac-w243`](https://data.cityofnewyork.us/d/5uac-w243) | not checked | same |
| NYPD transit crime reports (Admin Code 14-150(d)) | [transit-bus.page](https://www.nyc.gov/site/nypd/stats/reports-analysis/transit-bus.page) | CY 2020–2025 posted | nyc.gov terms |
| NYPD year-end 2025 release | [PR001, 2026-01-06](https://www.nyc.gov/site/nypd/news/PR001/nypd-safest-year-ever-gun-violence-fewest-shooting-incidents-shooting-victims) | 2026-01-06 | nyc.gov terms |
| MTA Daily Ridership and Traffic: Beginning 2020 | [`sayj-mze2`](https://data.ny.gov/d/sayj-mze2) | rows 2026-11-13 | [NY Open Data terms](https://data.ny.gov/download/77gx-ii52/application%2Fpdf); attribution: MTA |
| MTA Subway Station Monthly Ridership: Beginning Feb 2017 | [`ak4z-sape`](https://data.ny.gov/d/ak4z-sape) | rows 2026-12-11 | same |
| MTA official annual subway ridership | [mta.info ridership 2025](https://www.mta.info/agency/new-york-city-transit/ridership/2025) | — | mta.info terms |

The `qgea-i56i` portal description still says it covers "2006 to the end of last year (2019)". The rows actually run through 2025.

## 1. Subway scope in `qgea-i56i`

Relevant fields: `cmplnt_num`, `cmplnt_fr_dt` (occurrence), `rpt_dt` (report), `ky_cd`, `ofns_desc`, `law_cat_cd`, `juris_desc`, `transit_district`, `station_name`, `prem_typ_desc`, `boro_nm`, `latitude`, `longitude`.

**Trap: murders have no `transit_district`.** All 67 murders (`ky_cd='101'`) under `juris_desc='N.Y. TRANSIT POLICE'` from 2006 to 2025 have a null `transit_district`. A `transit_district` filter therefore drops every subway murder.

```
$select=date_extract_y(cmplnt_fr_dt) as y,count(*),count(transit_district) as td
$where=ky_cd='101' AND juris_desc='N.Y. TRANSIT POLICE'
$group=y
```

Transit Police murders by occurrence year: 2020: 7, 2021: 7, 2022: 11, 2023: 4, 2024: 10, 2025: 4.

Other observations:
- Rows from 2024–2025 that have a `transit_district`, by jurisdiction: Transit Police 61,318; NYPD 103; MTA PD 4; Port Authority 4; Housing 2.
- `station_name` and lat/lon are populated on every 2020–2025 row that has a `transit_district`.
- Some dates are invalid (1016, 1955, 1990, …), and 51 rows are dated 2005. Start the series at 2006-01-01.

**Recommendation:** use `juris_desc='N.Y. TRANSIT POLICE'` as the base subway scope. Do not filter on `transit_district`.

## 2. Reconciliation with NYPD official totals (7 major felonies, subway)

| Year | Dataset, occurrence date | NYPD official | Difference |
|---|---|---|---|
| 2024 | 2,237 | 2,251 | −14 (−0.6%) |
| 2025 | 2,195 | 2,160 | +35 (+1.6%) |

The dataset figure is `ky_cd IN ('104','105','106','107','109','110')` (rape, robbery, felony assault, burglary, grand larceny, grand larceny of motor vehicle) with `transit_district>0`, plus `ky_cd='101'` (murder) with Transit Police jurisdiction. Code `108` is not included. In 2024–2025 no transit rows have `ky_cd='110'`, so it contributes zero. The NYPD figures are from the 2026-01-06 release.

| Offense | 2024 dataset / official | 2025 dataset / official |
|---|---|---|
| Murder | 10 / 10 | 4 / 4 |
| Robbery (`105`) | 459 / 455 | 404 / 398 |

These small differences are expected. CompStat counts by report date and applies reclassifications, while the open dataset is a later snapshot keyed here by occurrence date. The site should state which date basis it uses and never mix the two in one series.

Major felonies with a `transit_district`, by year (excludes murder): 2006: 2,606 · 2010: 2,184 · 2015: 2,481 · 2019: 2,517 · 2020: 1,754 · 2021: 1,803 · 2022: 2,345 · 2023: 2,324 · 2024: 2,227 · 2025: 2,191.

## 3. Trap: fare-evasion enforcement inflates "all complaints"

| Year | All complaints with a `transit_district` | `ky_cd 343` theft of services (fare evasion) |
|---|---|---|
| 2023 | 14,835 | 1,730 |
| 2024 | 27,041 | 11,018 |
| 2025 | 34,418 | 13,686 |

Most of the growth in all complaints is fare-evasion enforcement, while major felonies fell. **Recommendation:** make major felonies (or violent offenses) the default KPI. Either exclude `ky_cd 343` from "crime" totals or chart it separately with a note about enforcement.

## 4. Admin Code 14-150(d) transit reports

The calendar-year PDFs give grand totals of 4,953 (2023) and 5,044 (2024). They count a defined list of offenses, not all complaints, so their grand totals cannot be compared with dataset totals. Use them only offense by offense, and download the `.xlsx` versions rather than reading the PDFs.

## 5. MTA denominator

- MTA counts entries, including bus-to-subway transfers and out-of-system transfers. It excludes employees and in-system transfers.
- `sayj-mze2`, `mode='Subway'`: starts 2020-03-01, so it cannot supply rates for earlier years.

| Year | `sayj-mze2` sum | MTA official | Difference |
|---|---|---|---|
| 2024 | 1,194,201,853 | 1,194,866,357 | −0.06% |
| 2025 | 1,282,466,281 | 1,281,883,362 | +0.05% |

- `ak4z-sape` counts monthly entries by `station_complex_id` from February 2017. NYPD `station_name` is free text with no complex ID. Station-level rates need a hand-checked crosswalk, so keep them off the site until one exists.

## 6. Resulting systemwide rate

Subway major felonies per million subway trips, from NYPD and MTA official annual totals:

- 2024: 2,251 / 1,194,866,357 × 10⁶ = **1.88**
- 2025: 2,160 / 1,281,883,362 × 10⁶ = **1.69**

Both terms cover a calendar year and the whole subway system, which meets the matching-coverage rule in `tools/rates.py`.

## Open items

- Validate `5uac-w243` (current year) scope and field parity with the historic dataset.
- Build and review the station crosswalk before any station map shows rates.
- Review the D3 site on mobile and desktop once a preview exists (issue #5).
