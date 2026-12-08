# Flyway Risk

**[Try it live](https://flyway-risk.vercel.app)**: no sign-up needed.

[![Flyway Risk home page](docs/images/home.jpg)](https://flyway-risk.vercel.app)

**Where H5N1 bird flu is likely to turn up next: a weekly, county-level chance of a new confirmed detection
in the next four weeks, explained in plain words and scored against what happened.**

Pick a county and see the chance that a poultry flock there (or any bird) is confirmed with H5N1 in the next
four weeks, why ("3 wild-bird detections within 100 km in the past 4 weeks; the closest 180 km to the north"),
and how that county's forecast has moved week by week. The map draws the four North American flyways as
flowing migration paths, with risk glowing where the birds are headed, and a replay shows the last twelve
weeks of detections becoming this week's odds.

**This is a risk-awareness tool. It is not official guidance and a forecast is never a confirmed case.**
It gives no health or safety advice. Confirmed cases are published by
[USDA APHIS](https://www.aphis.usda.gov/livestock-poultry-disease/avian/avian-influenza); sick birds are reported
through USDA or state animal health officials.

## Why this exists

Poultry farmers decide when to tighten biosecurity, state veterinarians decide where to sample, and wildlife
rehabilitators decide how careful to be with incoming waterfowl. USDA publishes detections after the fact,
research risk maps (2025-26 preprints) are not run live, and public dashboards show counts, not forecasts.

## How accurate it is

Rolling-origin backtest, every Monday from 2 January 2023 to 26 October 2026 (3,142 counties x 200 weeks).
Models were refitted every four weeks on outcomes already over that Monday (plus a week for APHIS to post
results). Lower Brier score and log loss are better; "top 5%" is the share of counties with a detection that the
model had ranked in that week's riskiest 5%.

**Poultry flock detection within four weeks** (4,233 county-windows, base rate 0.67%)

| Model | Brier | Log loss | Top 5% |
|---|---|---|---|
| Published blend | 0.00676 | 0.0345 | 39% |
| Gradient boosting alone | 0.00706 | 0.0356 | 38% |
| Self-exciting (Hawkes) | **0.00651** | 0.0348 | 30% |
| Seasonal record | 0.00722 | 0.0428 | 22% |
| Same as last month | 0.00659 | 0.0390 | 15% |

**Any detection, wild bird or flock** (20,309 county-windows, base rate 3.2%)

| Model | Brier | Log loss | Top 5% |
|---|---|---|---|
| Published blend | **0.02934** | **0.1223** | 31% |
| Gradient boosting alone | 0.02996 | 0.1235 | 31% |
| Self-exciting (Hawkes) | 0.03016 | 0.1286 | 21% |
| Seasonal record | 0.03201 | 0.1546 | 22% |
| Same as last month | 0.03018 | 0.1349 | 20% |

What that means, plainly:

- **For poultry flocks, the published forecast's Brier score is 2.6% worse than "same as last month"** over the
  whole period. The loss comes from the first season (2022-23: Brier 0.00723 against 0.00398), which was forecast
  with under a year of history. In every season since (2023-24 through 2026-27 so far) it beat that baseline,
  by 2.6% to 5.1%. The self-exciting process alone had the lowest poultry Brier overall.
- For any detection, the published forecast beat "same as last month" by 2.8% and the seasonal record by 8.3%,
  again losing only in 2022-23.
- It ranks counties much better than either baseline: its riskiest 5% of counties held 39% of the later flock
  detections, against 15% for "same as last month".
- It is too confident at the top. Poultry forecasts averaging 55% came true 20% of the time, and those averaging
  14% came true 9% of the time. Below about 3% it is close to calibrated. The site says so next to any chance of
  5% or more.
- The blend (logistic regression on the logits of gradient boosting, "same as last month", the seasonal record
  and the self-exciting process) is fitted for each four-week block only on earlier weeks whose outcome was
  known. Which inputs to include was chosen after looking at the backtest, which flatters it slightly.

The site's scorecard shows these numbers, a calibration chart and a season-by-season table. Forecasts published
from 30 November 2026 on are stored unchanged and scored as their four weeks finish.

## How it works

`engine/flyway/` (Python: numpy, scipy, pandas, scikit-learn):

| Module | What it does |
|---|---|
| `fetch.py` | Downloads APHIS's public tables (wild birds, poultry flocks, livestock), US county shapes and the 2022 Census of Agriculture county file (about 13 MB) |
| `data.py` | Places every detection in a county (FIPS) and dates it by the day it was confirmed; assigns USFWS administrative flyways (split at the Continental Divide in MT, WY, CO, NM); poultry density from 2022 poultry and egg sales |
| `weather.py` | Weekly mean and minimum temperature per state from Open-Meteo |
| `features.py` | County-week panel: detections in the county and within 100 / 300 km, 300 to 900 km north and south along the same flyway, the same weeks in earlier years, weeks since the last detection, flyway and national activity, dairy herds in the state, season, weather; and the outcome over the next four weeks |
| `models.py` | Gradient boosting; a discrete-time self-exciting (Hawkes) process; "same as last month"; the county's seasonal record shrunk to its flyway's; the published blend (logistic regression on the logits of all four, fitted only on earlier known weeks) |
| `backtest.py` | Rolling-origin backtest: every Monday since 2023, models refitted on outcomes already over that day |
| `forecast.py` | This week's forecast, plain-words reasons (each feature group switched off to see how far the chance falls), live scoring of finished weeks, site export |
| `check.py` | Refuses to publish a stale, partial or malformed export |

`web/` (Next.js 16, Tailwind 4, d3-geo on canvas, Apache ECharts): the map and county finder, the replay, and the
scorecard. `.github/workflows/weekly.yml` refreshes everything every Monday and commits the new forecast.
Vercel's Git integration (project root `web/`, production branch `main`) deploys every push to `main`, so that
weekly commit puts the new forecast live with no manual step.

## Run it

```bash
python -m venv .venv && .venv/bin/pip install numpy scipy pandas scikit-learn openpyxl requests pytest ruff playwright
PYTHONPATH=engine .venv/bin/python -m flyway.fetch --static      # ~13 MB
PYTHONPATH=engine .venv/bin/python -m flyway.weather --history   # Open-Meteo, once
PYTHONPATH=engine .venv/bin/python -m flyway.backtest            # scorecard
PYTHONPATH=engine .venv/bin/python -m flyway.forecast --backfill # this week + replay weeks
cd web && npm install && node scripts/geo.mjs && npm run dev
```

Checks: `pytest`, `ruff check engine tests`, `node --experimental-strip-types --test web/src/lib/data.test.ts`,
`npm run build`, and `python tests/e2e/journey.py --web http://localhost:3109` against `next start -p 3109`.

## Data and limits

- Detections: USDA APHIS public tables. Wild-bird results are dated by the laboratory test (often two weeks or
  more after collection) and are backfilled; the backtest uses today's tables, so it may know a little more
  about the past than a forecaster did at the time.
- Wild-bird detections follow sampling effort (hunter harvest, carcass reports), not only where the virus is.
- Dairy herds are published by state only. Poultry density is 2022 sales value, not live bird counts (the
  inventory table is only in a 465 MB bulk file).
- Flyways follow the USFWS administrative boundaries; flow paths on the map are schematic within them.
- eBird migration layers (which need an access key) are not used.

Not affiliated with USDA, USFWS or any state agency.

## Licence

MIT
