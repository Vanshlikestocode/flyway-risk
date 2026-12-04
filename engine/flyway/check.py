"""Gate on the exported site data: fail loudly rather than publish a broken or stale forecast.

  python -m flyway.check
"""

from __future__ import annotations

import json
import sys

import pandas as pd

from .data import ROOT

WEB = ROOT / "web" / "public" / "data"


def problems() -> list[str]:
    out = []
    c = json.loads((WEB / "counties.json").read_text())
    n = len(c["fips"])
    f = json.loads((WEB / "forecast.json").read_text())
    week = pd.Timestamp(f["week"])
    if week.weekday() != 0:
        out.append(f"forecast week {week.date()} is not a Monday")
    if (pd.Timestamp.today() - week).days > 8:
        out.append(f"forecast week {week.date()} is more than a week old")
    if (pd.Timestamp.today() - pd.Timestamp(f["data_through"])).days > 21:
        out.append(f"APHIS data ends {f['data_through']}: the source may have stopped updating")
    for tg, v in f["forecast"].items():
        for k in ("p", "rank", "hawkes", "seasonal"):
            arr = v[k]
            if len(arr) != n:
                out.append(f"{tg}.{k} has {len(arr)} values for {n} counties")
            elif not all(isinstance(x, int) and 0 <= x <= 10000 for x in arr):
                out.append(f"{tg}.{k} has values outside 0..10000")
        if max(v["p"]) == 0:
            out.append(f"{tg}: every county is zero")
    for k, arr in f["facts"].items():
        if len(arr) != n:
            out.append(f"facts.{k} has {len(arr)} values for {n} counties")
    weeks = json.loads((WEB / "weeks.json").read_text())
    if not weeks or any(len(w["y_poultry"]) != n for w in weeks):
        out.append("replay weeks missing or the wrong length")
    card = json.loads((WEB / "scorecard.json").read_text())
    if "results" not in card or "live" not in card:
        out.append("scorecard missing results or live weeks")
    return out


def main() -> None:
    p = problems()
    for x in p:
        print("FAIL", x)
    if p:
        sys.exit(1)
    print("export ok")


if __name__ == "__main__":
    main()
