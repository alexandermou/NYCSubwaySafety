"""Verify the GitHub issue-to-review workflow without credentials."""
import re
from pathlib import Path

import yaml

root = Path(__file__).resolve().parents[1]
github = root / ".github"
forms = github / "ISSUE_TEMPLATE"
labels = yaml.safe_load((github / "labels.yml").read_text())
names = {row["name"] for row in labels}
if len(names) != len(labels):
    raise SystemExit("Duplicate label definition")

registry = (root / "docs/AGENTS_REGISTRY.md").read_text()
agents = set(re.findall(r"`(agent:[a-z0-9-]+)`", registry))
if not agents or agents != {name for name in names if name.startswith("agent:")}:
    raise SystemExit("Agent registry and agent labels disagree")

required = {"status:claimed", "status:review", "needs-owner"}
for kind in ("task", "bug", "debate"):
    form = yaml.safe_load((forms / f"{kind}.yml").read_text())
    assigned = set(form["labels"])
    expected = {"status:open"}
    if kind != "task":
        expected.add(kind)
    if not expected <= assigned:
        raise SystemExit(f"{kind} form lacks {sorted(expected - assigned)}")
    required.update(assigned)
    ids = [field["id"] for field in form["body"] if field["type"] != "markdown"]
    if not ids or len(ids) != len(set(ids)):
        raise SystemExit(f"Missing or duplicate input IDs in {kind}")

if required - names:
    raise SystemExit(f"Undefined workflow labels: {sorted(required - names)}")
rules = [line.split() for line in (github / "CODEOWNERS").read_text().splitlines()
         if line.strip() and not line.lstrip().startswith("#")]
if rules != [["*", "@alexandermou"]]:
    raise SystemExit("Expected one owner rule covering every file")
print("Issue forms, agent labels and owner routing OK")
