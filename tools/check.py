"""Baseline repo checks. Add app tests here as the dashboard is built."""
import json, pathlib, sys

root = pathlib.Path(__file__).resolve().parent.parent
errors = []
for f in ["README.md", "AGENTS.md", "IMPOSSIBLE.md", "docs/COLLAB.md", ".github/CODEOWNERS"]:
    if not (root / f).is_file():
        errors.append("missing " + f)
for p in root.rglob("*"):
    if ".git" in p.parts or not p.is_file():
        continue
    text = p.read_text(encoding="utf-8", errors="ignore")
    if any(l.startswith(("<<<<<<< ", ">>>>>>> ")) for l in text.splitlines()):
        errors.append("merge conflict marker in %s" % p.relative_to(root))
    if p.suffix == ".json":
        try:
            json.loads(text)
        except ValueError as e:
            errors.append("bad JSON in %s: %s" % (p.relative_to(root), e))
# Site: scripts must be local (no CDNs or trackers), and vendored code keeps its license.
site = root / "site"
if site.is_dir():
    import re
    for page in site.glob("*.html"):
        for src in re.findall(r'<script[^>]*\bsrc="([^"]+)"', page.read_text(encoding="utf-8")):
            if "//" in src:
                errors.append("external script %s in %s" % (src, page.relative_to(root)))
            elif not (site / src).is_file():
                errors.append("missing script %s in %s" % (src, page.relative_to(root)))
    if (site / "vendor").is_dir() and not (site / "vendor" / "LICENSE-d3.txt").is_file():
        errors.append("site/vendor is missing LICENSE-d3.txt")
import subprocess
subprocess.run([sys.executable, "-IB", "-m", "unittest", "discover", "-s",
                str(root / "tools"), "-p", "test_stations.py"], check=True)
print("\n".join(errors) or "checks OK")
sys.exit(1 if errors else 0)
