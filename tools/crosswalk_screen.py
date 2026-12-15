"""Screen NYPD Transit station names against MTA station complexes (issue #9).

Rule: each report location is assigned to the nearest complex, within 400 m, among
the same-borough complexes whose name matches the NYPD station name (order-insensitive
segments, common abbreviations). Locations 400-800 m from every allowed complex are held
for review, and locations about equally close to two allowed complexes are flagged, not
assigned. Only complete report months are screened, historic data first and the
current-year source only after it ends (same groups as station_feed.py). Reviewed overrides in data/crosswalk_overrides.csv
replace or reject that set. Writes data/crosswalk_candidates.csv, one row per NYPD
(borough, station_name), for review. Police coordinates never leave this script:
only complex IDs, names, distance bands and shares are written.

Run in GitHub Actions (data portals are reachable there):
    python3 -IB tools/crosswalk_screen.py data/crosswalk_candidates.csv
"""
import csv
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import refresh  # noqa: E402  (shared retrying reader)
from pipeline import BORO, query, MTA  # noqa: E402

NYPD = "https://data.cityofnewyork.us"
CODES = "101,104,105,106,107,109,110"
NEAR_M = 150
PLACEHOLDER = {"", "(NULL)", "NULL", "UNKNOWN", "N/A", "NONE", "(NONE)"}
ALIASES = {
    "STREET": "ST", "STREETS": "ST", "STS": "ST", "AVENUES": "AV", "AVENUE": "AV", "AVE": "AV", "AVS": "AV", "BOULEVARD": "BLVD",
    "ROAD": "RD", "PARKWAY": "PKWY", "SQUARE": "SQ", "PLACE": "PL", "PLAZA": "PLZ",
    "EAST": "E", "WEST": "W", "NORTH": "N", "SOUTH": "S", "HEIGHTS": "HTS", "HTS.": "HTS",
    "TERMINAL": "TERM", "TERMINUS": "TERM", "CENTER": "CTR", "CENTRE": "CTR", "JUNCTION": "JCT",
    "PARK": "PK", "BEACH": "BCH", "BRIDGE": "BR", "COURT": "CT", "HOUSE": "HSE", "LANE": "LN",
    "MOUNT": "MT", "FORT": "FT", "SAINT": "ST", "UNIVERSITY": "UNIV", "COLLEGE": "COL",
    "HIGHWAY": "HWY", "EXPRESSWAY": "EXPY", "TURNPIKE": "TPKE", "DRIVE": "DR", "GARDENS": "GDNS",
}
STOP = {"THE", "OF", "AND", "STATION", "STA", "SUBWAY", "LINE"}


def segments(name):
    """Canonical token set per hyphen/slash segment, order-insensitive across segments."""
    name = re.sub(r"\b(\d+)(ST|ND|RD|TH)\b", r"\1", " ".join(name.upper().split()))
    out = []
    for part in re.split(r"\s*[-/–]\s*", name):
        toks = [ALIASES.get(t, t) for t in re.findall(r"[A-Z0-9]+", part)]
        toks = frozenset(t for t in toks if t not in STOP)
        if toks:
            out.append(toks)
    return out


DIRECTIONS = {"E", "W", "N", "S"}


def seg_match(x, y):
    """Segments match if equal, or one contains the other with no extra direction word
    (so 149 St matches 149 St, but not E 149 St)."""
    if x == y:
        return True
    small, big = (x, y) if len(x) <= len(y) else (y, x)
    return small <= big and not (big - small) & DIRECTIONS


def score_parts(nypd, mta):
    """Return (all_short_segments_match, number_of_nypd_segments_matched)."""
    nypd = " ".join(nypd.upper().split())
    if len(nypd) >= 30:  # NYPD station_name is cut at 30 characters: let the last word be a prefix
        m = re.search(r"([A-Z0-9]+)\W*$", nypd)
        if m:
            full = [w for w in re.findall(r"[A-Z0-9]+", mta.upper()) if w.startswith(m.group(1))]
            if full:
                nypd = nypd[:m.start(1)] + full[0]
    sa, sb = segments(nypd), segments(mta)
    if not sa or not sb:
        return False, 0
    matched = sum(1 for x in sa if any(seg_match(x, y) for y in sb))
    short_ok = all(any(seg_match(x, y) for y in (sb if len(sa) <= len(sb) else sa))
                   for x in (sa if len(sa) <= len(sb) else sb))
    return short_ok, matched


def score(a, b):
    """1.0 when every segment of the shorter name matches a segment of the other."""
    ok, _ = score_parts(a, b)
    if ok:
        return 1.0
    sa, sb = segments(a), segments(b)
    if not sa or not sb:
        return 0.0
    ta, tb = frozenset().union(*sa), frozenset().union(*sb)
    return min(0.9, round(len(ta & tb) / len(ta | tb), 2))  # same words in other segments is not a match


def meters(a, b):
    (y1, x1), (y2, x2) = a, b
    return 6371000 * math.hypot(y1 - y2, (x1 - x2) * math.cos((y1 + y2) / 2))


def complexes():
    rows = query(MTA, "39hk-dx4f", "complex_id,stop_name,borough,daytime_routes,gtfs_latitude,gtfs_longitude")
    cx = {}
    for r in rows:
        c = cx.setdefault(r["complex_id"], {"names": set(), "borough": BORO[r["borough"]], "pts": [], "routes": set()})
        c["names"].add(" ".join(r["stop_name"].split()))
        c["routes"].update(r["daytime_routes"].split())
        c["pts"].append((math.radians(float(r["gtfs_latitude"])), math.radians(float(r["gtfs_longitude"]))))
    return cx


def police_groups():
    """Same report-month groups as the published station feed, complete months only."""
    import station_feed  # local import: station_feed imports this module
    rows, last_day = station_feed.groups()
    keep = set(station_feed.complete_months(last_day))
    return [g for g in rows if g["m"][:7] in keep]


def band(d):
    return "<50" if d < 50 else "<150" if d < 150 else "<400" if d < 400 else "<800" if d < 800 else "800+"


MAX_M = 400     # nearest name-matched complex must be this close to be assigned
REVIEW_M = 800  # 400-800 m: held for review (Codex, #9), not assigned
TIE_M = 5       # two allowed complexes within this many metres of each other: flagged, not assigned


def overrides(path="data/crosswalk_overrides.csv"):
    """Reviewed decisions: borough,nypd_station_name,complex_ids,decision,reason.
    decision=accept replaces the spelling-matched set; decision=reject assigns nothing."""
    out = {}
    if Path(path).is_file():
        for r in csv.DictReader(open(path, newline="")):
            ids = {i for i in r["complex_ids"].split(";") if i}
            out[r["borough"].strip().upper(), " ".join(r["nypd_station_name"].upper().split())] = (r["decision"].strip(), ids, r["reason"])
    return out


def make_matcher(cx, over):
    """Return (allowed, assign). allowed(boro, name) -> (source, complex_ids).
    assign(boro, name, lat, lon) -> (complex_id or None, reason, nearest_id, metres)."""
    by_boro = defaultdict(list)
    for cid, c in cx.items():
        by_boro[c["borough"]].append(cid)
    allowed_cache = {}

    def allowed(boro, name):
        key = (boro, name)
        if key not in allowed_cache:
            if key in over:
                dec, ids, _ = over[key]
                allowed_cache[key] = (dec, ids if dec == "accept" else set())
            elif name in PLACEHOLDER or boro not in by_boro:
                allowed_cache[key] = ("rule", set())
            else:
                spec = {}
                for cid in by_boro[boro]:
                    parts = [score_parts(name, m) for m in cx[cid]["names"]]
                    best = max((k for ok_, k in parts if ok_), default=0)
                    if best:
                        spec[cid] = best
                top = max(spec.values(), default=0)
                # Most specific matches only: 116 St-Columbia University beats other 116 St stations.
                allowed_cache[key] = ("rule", {c for c, k in spec.items() if k == top})
        return allowed_cache[key]

    def assign(boro, name, lat, lon):
        source, ok = allowed(boro, name)
        try:
            y, x = math.radians(float(lat)), math.radians(float(lon))
        except (TypeError, ValueError):
            return None, "no_point", "", None
        dists = {cid: min(meters((y, x), q) for q in c["pts"]) for cid, c in cx.items()}
        nearest = min(sorted(dists), key=dists.get)
        if not ok:
            return None, ("no_name_match" if source == "rule" else "rejected"), nearest, dists[nearest]
        ranked = sorted(ok, key=lambda c: (dists[c], c))
        best = ranked[0]
        if dists[best] > REVIEW_M:
            return None, "too_far", nearest, dists[nearest]
        if dists[best] > MAX_M:
            return None, "review_400_800", best, dists[best]
        if len(ranked) > 1 and dists[ranked[1]] - dists[best] <= TIE_M:
            return None, "equidistant", best, dists[best]
        return best, "assigned", nearest, dists[best]

    return allowed, assign


def main(out):
    cx = complexes()
    allowed, assign = make_matcher(cx, overrides())
    pairs = defaultdict(lambda: {"n": 0, "assigned": Counter(), "why": Counter(), "near_un": Counter(), "dist": Counter()})
    for g in police_groups():
        name = " ".join((g.get("station_name") or "").upper().split())
        boro = " ".join((g.get("boro_nm") or "").upper().split())
        n = int(g["n"])
        p = pairs[boro, name]
        p["n"] += n
        cid, why, nearest, d = assign(boro, name, g.get("latitude"), g.get("longitude"))
        if cid is None:
            p["why"][why] += n
            if nearest:
                p["near_un"][nearest] += n
            continue
        p["assigned"][cid] += n
        p["dist"][band(d)] += n
    rows = []
    for (boro, name), p in sorted(pairs.items(), key=lambda kv: -kv[1]["n"]):
        source, ok = allowed(boro, name)
        a = sum(p["assigned"].values())
        share = a / p["n"] if p["n"] else 0
        un_id = (p["near_un"].most_common(1) or [("", 0)])[0][0]
        status = ("placeholder" if name in PLACEHOLDER else "reviewed_reject" if source == "reject"
                  else "all_matched" if a == p["n"] else "most_matched" if share >= 0.9 else "partial" if share > 0 else "unmatched")
        rows.append({
            "borough": boro, "nypd_station_name": name, "reports": p["n"], "assigned": a,
            "assigned_complexes": ";".join(f"{c}:{k}" for c, k in p["assigned"].most_common()),
            "assigned_names": " | ".join(" / ".join(sorted(cx[c]["names"])) for c, _ in p["assigned"].most_common(3)),
            "assigned_dist_bands": " ".join(f"{k}:{v}" for k, v in sorted(p["dist"].items())),
            "name_matched_ids": ";".join(sorted(ok)), "source": source,
            "unassigned_reasons": " ".join(f"{k}:{v}" for k, v in sorted(p["why"].items())),
            "unassigned_nearest_id": un_id,
            "unassigned_nearest_name": " / ".join(sorted(cx[un_id]["names"])) if un_id else "",
            "unassigned_nearest_routes": " ".join(sorted(cx[un_id]["routes"])) if un_id else "",
            "status": status,
        })
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    total = sum(r["reports"] for r in rows)
    assigned = sum(r["assigned"] for r in rows)
    by = Counter()
    for r in rows:
        by[r["status"]] += 1
    print(f"::notice::Crosswalk screen: {assigned}/{total} reports assigned ({assigned / total:.1%}); "
          f"pairs " + ", ".join(f"{k} {v}" for k, v in sorted(by.items())))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "data/crosswalk_candidates.csv")
