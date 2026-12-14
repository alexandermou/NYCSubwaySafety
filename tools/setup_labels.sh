#!/bin/sh
# Owner runs once from the repo root: sh tools/setup_labels.sh  (needs gh auth)
sed -n 's/.*name: "\([^"]*\)", color: "\([^"]*\)", description: "\([^"]*\)".*/\1|\2|\3/p' .github/labels.yml |
while IFS='|' read -r n c d; do gh label create "$n" --color "$c" --description "$d" --force; done
