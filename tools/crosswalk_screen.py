"""Screen NYPD Transit station names against MTA station complexes (issue #9).

Writes data/crosswalk_candidates.csv: one row per NYPD (borough, station_name)
with report counts, the complexes nearest to those reports, a spelling score and
a proposed status for human review. Police coordinates never leave this script:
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
    "STREET": "ST", "STS": "ST", "AVENUE": "AV", "AVE": "AV", "AVS": "AV", "BOULEVARD": "BLVD",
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


def score(a, b):
    """1.0 when every segment of the shorter name appears in the other; Jaccard otherwise."""
    sa, sb = segments(a), segments(b)
    if not sa or not sb:
        return 0.0
    ta, tb = frozenset().union(*sa), frozenset().union(*sb)
    short, long_ = (sa, sb) if len(sa) <= len(sb) else (sb, sa)
    if all(any(s <= l or l <= s for l in long_) for s in short):
        return 1.0
    return min(0.9, round(len(ta & tb) / len(ta | tb), 2))  # same words in different segments is not a match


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
    groups = []
    for source in refresh.SOURCES:
        where = ("rpt_dt >= '2024-01-01T00:00:00' AND juris_desc='N.Y. TRANSIT POLICE' "
                 f"AND ky_cd IN ({CODES})")
        groups += query(NYPD, source, "station_name,boro_nm,latitude,longitude,count(distinct cmplnt_num) as n",
                        where=where, group="station_name,boro_nm,latitude,longitude")
    return groups


def band(d):
    return "<50" if d < 50 else "<150" if d < 150 else "<400" if d < 400 else "400+"


def main(out):
    cx = complexes()
    pairs = defaultdict(lambda: {"n": 0, "nearest": Counter(), "within": Counter(), "dist": Counter(), "nopoint": 0})
    for g in police_groups():
        name = " ".join((g.get("station_name") or "").upper().split())
        boro = " ".join((g.get("boro_nm") or "").upper().split())
        n = int(g["n"])
        p = pairs[boro, name]
        p["n"] += n
        try:
            y, x = math.radians(float(g["latitude"])), math.radians(float(g["longitude"]))
        except (TypeError, ValueError, KeyError):
            p["nopoint"] += n
            continue
        best = min(((min(meters((y, x), q) for q in c["pts"]), cid) for cid, c in cx.items()))
        p["nearest"][best[1]] += n
        p["dist"][band(best[0])] += n
        for cid, c in cx.items():
            if min(meters((y, x), q) for q in c["pts"]) <= NEAR_M:
                p["within"][cid] += n
    rows = []
    for (boro, name), p in sorted(pairs.items(), key=lambda kv: -kv[1]["n"]):
        named = name not in PLACEHOLDER
        cand = []
        for cid, c in cx.items():
            s = max(score(name, m) for m in c["names"]) if named else 0.0
            if s >= 0.5 or cid in p["nearest"]:
                cand.append((s, p["nearest"][cid], cid))
        cand.sort(key=lambda t: (-t[0], -t[1]))
        same_boro = [t for t in cand if cx[t[2]]["borough"] == boro]
        top = (same_boro or cand or [(0.0, 0, "")])[0]
        near_cid, near_n = (p["nearest"].most_common(1) or [("", 0)])[0]
        located = p["n"] - p["nopoint"]
        share = round(near_n / located, 2) if located else 0
        spelled = [t for t in cand if t[0] == 1.0]
        if not named:
            status = "placeholder"
        elif top[0] == 1.0 and top[2] == near_cid and share >= 0.8 and len({t[2] for t in spelled if cx[t[2]]["borough"] == boro}) == 1:
            status = "proposed"
        elif top[0] >= 0.5 or share >= 0.8:
            status = "review"
        else:
            status = "unresolved"
        rows.append({
            "borough": boro, "nypd_station_name": name, "reports": p["n"], "no_point": p["nopoint"],
            "spelling_match_id": top[2] if top[0] >= 0.5 else "",
            "spelling_match_name": " / ".join(sorted(cx[top[2]]["names"])) if top[0] >= 0.5 else "",
            "spelling_score": top[0],
            "spelling_matches_same_borough": len({t[2] for t in spelled if cx[t[2]]["borough"] == boro}),
            "nearest_id": near_cid, "nearest_name": " / ".join(sorted(cx[near_cid]["names"])) if near_cid else "",
            "nearest_routes": " ".join(sorted(cx[near_cid]["routes"])) if near_cid else "",
            "nearest_share": share,
            "dist_bands": " ".join(f"{k}:{v}" for k, v in sorted(p["dist"].items())),
            "complexes_within_150m": len(p["within"]),
            "proposed_status": status,
        })
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    total = sum(r["reports"] for r in rows)
    by = Counter()
    for r in rows:
        by[r["proposed_status"]] += r["reports"]
    print(f"::notice::Crosswalk screen {len(rows)} pairs, {total} reports: " +
          ", ".join(f"{k} {v} ({v / total:.1%})" for k, v in sorted(by.items())))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "data/crosswalk_candidates.csv")
