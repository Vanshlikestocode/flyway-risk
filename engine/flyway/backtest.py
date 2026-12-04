"""Rolling-origin backtest: every Monday from 2023 on, each model is refit (every `--every` weeks) on rows whose
4-week outcome was already known that Monday, then scored on that Monday's forecasts.

  python -m flyway.backtest                # writes reports/scorecard.json and data/backtest_predictions.csv.gz
"""

from __future__ import annotations

import argparse
import json
import time

import numpy as np
import pandas as pd

from . import data as D
from . import models as Mo
from .data import ROOT
from .features import START, H, build

TARGETS = {"y_poultry": "a poultry flock", "y_any": "any detection (wild bird or flock)"}
MODELS = ("published", "gbm", "hawkes", "seasonal", "persistence")
STACK_MIN_WEEKS = 26  # weeks of known as-of forecasts before the blend replaces raw gbm
BINS = [0, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.4, 1.0001]
FIRST = pd.Timestamp("2023-01-02")


def known_by(df: pd.DataFrame, t: int) -> pd.DataFrame:
    """Rows whose outcome window (plus a week of posting lag) had finished by Monday t."""
    return df[(df.t <= t - H - 1) & df.y_any.notna()]


def fit_all(train: pd.DataFrame, target: str, hawkes_grid: dict | None) -> dict:
    out = {"gbm": Mo.fit_gbm(train, target), "persistence": Mo.fit_persistence(train, target),
           "seasonal": Mo.fit_seasonal(train, target)}
    if hawkes_grid is None:
        out["hawkes"] = Mo.fit_hawkes(train, target)
    else:  # kernel scales stay at the first fit's choice; weights are refit
        saved = Mo.SIGMAS, Mo.BETAS
        Mo.SIGMAS, Mo.BETAS = (hawkes_grid["sigma"],), (hawkes_grid["beta"],)
        try:
            out["hawkes"] = Mo.fit_hawkes(train, target)
        finally:
            Mo.SIGMAS, Mo.BETAS = saved
    return out


def predict_all(ms: dict, rows: pd.DataFrame, target: str, full: pd.DataFrame) -> pd.DataFrame:
    return pd.DataFrame({
        "gbm": Mo.predict_gbm(ms["gbm"], rows),
        "hawkes": Mo.predict_hawkes(ms["hawkes"], rows),
        "persistence": Mo.predict_persistence(ms["persistence"], rows, target),
        "seasonal": Mo.predict_seasonal(ms["seasonal"], rows, target, full),
    }, index=rows.index)


def brier(p, y) -> float:
    return float(np.mean((p - y) ** 2))


def logloss(p, y) -> float:
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p)))


def capture(p, y, t, top=0.05) -> float:
    """Share of county-months with a detection whose county was in that week's riskiest `top` share."""
    d = pd.DataFrame({"p": p, "y": y, "t": t})
    d["rank"] = d.groupby("t").p.rank(ascending=False, pct=True, method="first")
    pos = d[d.y > 0]
    return float((pos["rank"] <= top).mean()) if len(pos) else float("nan")


def calibration(p, y) -> list[dict]:
    b = np.digitize(p, BINS) - 1
    out = []
    for i in range(len(BINS) - 1):
        m = b == i
        if m.sum() >= 50:
            out.append({"lo": BINS[i], "hi": min(BINS[i + 1], 1), "n": int(m.sum()), "mean_p": float(p[m].mean()),
                        "observed": float(y[m].mean()), "events": int(y[m].sum())})
    return out


def season_of(ts: pd.Series) -> pd.Series:
    """July-June surveillance years, e.g. '2025-26'."""
    y = ts.dt.year - (ts.dt.month < 7)
    return y.astype(str) + "-" + ((y + 1) % 100).astype(str).str.zfill(2)


def score(pred: pd.DataFrame, weeks: pd.DatetimeIndex) -> dict:
    out = {}
    for target in TARGETS:
        d = pred[pred.target == target]
        y = d.y.to_numpy()
        res = {"rows": len(d), "events": int(y.sum()), "base_rate": float(y.mean()), "models": {}}
        for m in MODELS:
            p = d[m].to_numpy()
            res["models"][m] = {"brier": brier(p, y), "logloss": logloss(p, y), "capture5": capture(p, y, d.t.to_numpy()),
                                "calibration": calibration(p, y)}
        ref = res["models"]["persistence"]["brier"]
        for m in MODELS:
            res["models"][m]["skill_vs_persistence"] = 1 - res["models"][m]["brier"] / ref
            res["models"][m]["skill_vs_seasonal"] = 1 - res["models"][m]["brier"] / res["models"]["seasonal"]["brier"]
        seasons = season_of(pd.Series(weeks[d.t.to_numpy()], index=d.index))
        res["by_season"] = [
            {"season": s, "events": int(g.y.sum()), **{m: brier(g[m].to_numpy(), g.y.to_numpy()) for m in MODELS},
             **{f"{m}_capture5": capture(g[m].to_numpy(), g.y.to_numpy(), g.t.to_numpy()) for m in MODELS}}
            for s, g in d.groupby(seasons)
        ]
        out[target] = res
    return out


def blend(pred: pd.DataFrame, t_first: int, t_last: int, every: int) -> tuple[np.ndarray, dict]:
    """Time-honest published forecast: each refit block uses a blend fitted only on earlier as-of forecasts whose
    outcome was known by then (raw gbm until there are STACK_MIN_WEEKS of them). Returns it and the final blends."""
    out = pred.gbm.to_numpy(dtype=float).copy()
    final = {}
    for target in TARGETS:
        is_t = (pred.target == target).to_numpy()
        if not is_t.any():
            continue
        for tr in range(t_first, t_last + 1, every):
            if tr - H - t_first < STACK_MIN_WEEKS:
                continue
            known = is_t & (pred.t <= tr - H - 1).to_numpy()
            m = Mo.fit_stack(pred[known], pred.y[known])
            blk = is_t & (pred.t >= tr).to_numpy() & (pred.t < tr + every).to_numpy()
            out[blk] = Mo.predict_stack(m, pred[blk])
        final[target] = Mo.fit_stack(pred[is_t], pred.y[is_t])
    return out, final


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--every", type=int, default=4)
    ap.add_argument("--limit", type=int, default=0, help="fit at most this many refit blocks in this run")
    a = ap.parse_args()
    df = build()
    weeks = pd.date_range(START, periods=df.t.max() + 1, freq="W-MON")
    t_first = int((FIRST - weeks[0]).days // 7)
    t_last = int(df[df.y_any.notna()].t.max())
    # each refit block is checkpointed, so the run can be stopped and resumed (or run a few blocks at a time)
    ck = ROOT / "data" / "bt"
    ck.mkdir(parents=True, exist_ok=True)
    gpath = ck / "hawkes_kernels.json"
    grids: dict[str, dict] = json.loads(gpath.read_text()) if gpath.exists() else {}
    t0 = time.time()
    done = 0
    for tr in range(t_first, t_last + 1, a.every):
        path = ck / f"{tr:04d}.csv.gz"
        if path.exists():
            continue
        if a.limit and done >= a.limit:
            print(f"stopped after {done} blocks (--limit); rerun to continue")
            return
        train = known_by(df, tr)
        rows = df[(df.t >= tr) & (df.t < min(tr + a.every, t_last + 1))]
        block = []
        for target in TARGETS:
            ms = fit_all(train, target, grids.get(target))
            if target not in grids:
                grids[target] = {"sigma": ms["hawkes"]["sigma"], "beta": ms["hawkes"]["beta"]}
                gpath.write_text(json.dumps(grids))
            p = predict_all(ms, rows, target, df)
            block.append(p.astype(np.float32).assign(t=rows.t, fips=rows.fips, target=target, y=rows[target]))
        pd.concat(block).to_csv(path, index=False, compression="gzip")
        done += 1
        print(f"  {weeks[tr].date()}  train {len(train):,} rows  ({time.time() - t0:.0f}s)", flush=True)
    blocks = [ck / f"{tr:04d}.csv.gz" for tr in range(t_first, t_last + 1, a.every)]
    preds = [pd.read_csv(b, dtype={"fips": str}) for b in blocks]
    pred = pd.concat(preds, ignore_index=True)
    pred["published"], stackers = blend(pred, t_first, t_last, a.every)
    (D.STORE / "stacker.json").write_text(json.dumps(stackers, indent=1))
    out_dir = ROOT / "data"
    pred.to_csv(out_dir / "backtest_predictions.csv.gz", index=False, compression="gzip")
    # the most recent backtest weeks double as the site's replay weeks (they are as-of forecasts too)
    fc = D.STORE / "forecasts"
    fc.mkdir(parents=True, exist_ok=True)
    for t in range(t_last - 15, t_last + 1):
        g = pred[pred.t == t][[*MODELS, "fips", "target"]]
        g.round(6).to_csv(fc / f"{weeks[t].date()}.csv.gz", index=False, compression="gzip")
    card = {"first_week": str(weeks[t_first].date()), "last_week": str(weeks[t_last].date()), "refit_every_weeks": a.every,
            "horizon_weeks": H, "hawkes_kernels": grids, "blend": stackers, "blend_min_weeks": STACK_MIN_WEEKS,
            "targets": TARGETS, "results": score(pred, weeks)}
    (ROOT / "reports").mkdir(exist_ok=True)
    (ROOT / "reports" / "scorecard.json").write_text(json.dumps(card, indent=1))
    for target, r in card["results"].items():
        print(f"\n{target}: {r['events']} events, base rate {r['base_rate']:.4f}")
        for m, v in r["models"].items():
            print(f"  {m:12s} brier {v['brier']:.5f}  logloss {v['logloss']:.4f}  top5% capture {v['capture5']:.2f}  "
                  f"skill vs persistence {v['skill_vs_persistence']:+.3f}  vs seasonal {v['skill_vs_seasonal']:+.3f}")


if __name__ == "__main__":
    main()
