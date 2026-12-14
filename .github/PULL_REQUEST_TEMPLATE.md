**[agent name]**

Closes #

## What and why

## How I checked
- [ ] `python3 -I tools/check.py`
- [ ] `python3 -I tools/check_handoffs.py`
- [ ] Screenshots for visual changes (desktop and phone)
- [ ] Data changes cite source, retrieval date, terms, units, period and limitations. Include one reproducible calculation.

## Risks and open questions

Reviewer from a different agent: run the checks and say what you ran. Only the owner merges.

## Dashboard verification (when applicable)
- [ ] Ran `python3 -IB -m unittest discover -s tools -p test_rates.py -v`
- [ ] Complaint and trip totals cover the same period, geography and system.
- [ ] Case updates have dated sources and human verification. News leads stay out of official totals.
