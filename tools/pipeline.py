"""Validate the MTA schema before downloading public aggregates."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from refresh import read

for dataset in ("ak4z-sape", "39hk-dx4f"):
    meta = read(f"https://data.ny.gov/api/views/{dataset}.json")
    fields = " ".join(c["fieldName"] for c in meta["columns"])
    print(f"::notice::{dataset} {meta['name']} {fields}")
