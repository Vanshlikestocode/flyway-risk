"""This week's forecast, its reasons, live scoring of past weeks, and the JSON the website reads.

  python -m flyway.forecast            # weekly: forecast the latest Monday, score finished weeks, export
  python -m flyway.forecast --backfill # once: as-of forecasts for recent weeks the backtest did not cover
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from . import data as D
from . import models as Mo
from .backtest import MODELS, TARGETS, brier, known_by
from .features import START, H, bearing, build, feature_cols

WEB = D.ROOT / "web" / "public" / "data"
FC = D.STORE / "forecasts"  # one immutable file per forecast week
REPLAY_WEEKS = 12

# Feature groups for the plain-words reasons: each is switched to a "quiet" value to see how much it moves the chance.
GROUPS = {
    "nearby": {"prefix": ("r100_", "r300_"), "set": {"nearest_km_2w": 3000, "nearest_poultry_km_4w": 3000}},
    "flyway": {"prefix": ("north_", "south_", "flyway_", "nation_"), "set": {}},
    "history": {"prefix": ("own_", "season_wild_prior", "season_poultry_prior"), "set": {"since_wild": 260, "since_poultry": 260}},
    "season": {"prefix": (), "set": {"season_sin": np.sin(2 * np.pi * 28 / 52.18), "season_cos": np.cos(2 * np.pi * 28 / 52.18)}},
}


def week_of(t: int) -> pd.Timestamp:
    return START + pd.Timedelta(weeks=t)


def fit_as_of(df: pd.DataFrame, t: int, target: str) -> dict:
    train = known_by(df, t)
    return {"gbm": Mo.fit_gbm(train, target), "hawkes": Mo.fit_hawkes(train, target),
            "persistence": Mo.fit_persistence(train, target), "seasonal": Mo.fit_seasonal(train, target)}


def stacker(target: str) -> dict:
    # shortcut: blend weights are the backtest's final fit, fixed between backtests; refit when the backtest is rerun
    return json.loads((D.STORE / "stacker.json").read_text())[target]


def predict(ms: dict, rows: pd.DataFrame, target: str, df: pd.DataFrame) -> pd.DataFrame:
    out = pd.DataFrame({
        "gbm": Mo.predict_gbm(ms["gbm"], rows), "hawkes": Mo.predict_hawkes(ms["hawkes"], rows),
        "persistence": Mo.predict_persistence(ms["persistence"], rows, target),
        "seasonal": Mo.predict_seasonal(ms["seasonal"], rows, target, df),
    }, index=rows.index)
    out.insert(0, "published", Mo.predict_stack(stacker(target), out))
    return out


def quiet(rows: pd.DataFrame, group: str) -> pd.DataFrame:
    g = GROUPS[group]
    q = rows.copy()
    for col in feature_cols(rows):
        if g["prefix"] and col.startswith(g["prefix"]):
            q[col] = 0
    for col, v in g["set"].items():
        q[col] = v
    return q


def save_week(t: int, rows: pd.DataFrame, preds: dict[str, pd.DataFrame]) -> Path:
    FC.mkdir(parents=True, exist_ok=True)
    out = pd.concat([p.assign(fips=rows.fips.to_numpy(), target=tg) for tg, p in preds.items()], ignore_index=True)
    path = FC / f"{week_of(t).date()}.csv.gz"
    out.round(6).to_csv(path, index=False, compression="gzip")
    return path


def load_week(week: pd.Timestamp) -> pd.DataFrame | None:
    path = FC / f"{week.date()}.csv.gz"
    return pd.read_csv(path, dtype={"fips": str}) if path.exists() else None


def live_scores(df: pd.DataFrame, launch: pd.Timestamp) -> list[dict]:
    """Score every stored forecast issued on or after launch whose 4 weeks (and a posting week) are over."""
    out = []
    labelled = df[df.y_any.notna()]
    for path in sorted(FC.glob("*.csv.gz")):
        week = pd.Timestamp(path.name[:10])
        if week < launch:
            continue
        t = int((week - START).days // 7)
        lab = labelled[labelled.t == t].set_index("fips")
        if lab.empty:
            out.append({"week": str(week.date()), "status": "waiting"})
            continue
        f = pd.read_csv(path, dtype={"fips": str})
        row = {"week": str(week.date()), "status": "scored"}
        for tg in TARGETS:
            g = f[f.target == tg].set_index("fips").join(lab[tg].rename("y"), how="inner")
            row[tg] = {"events": int(g.y.sum()), **{m: brier(g[m].to_numpy(), g.y.to_numpy()) for m in MODELS}}
        out.append(row)
    return out


def _fmt_pct(p: np.ndarray) -> list[int]:
    return np.round(np.clip(p, 0, 1) * 10000).astype(int).tolist()  # basis points


def export(df: pd.DataFrame, t_now: int, ms_now: dict[str, dict], launch: pd.Timestamp) -> None:
    WEB.mkdir(parents=True, exist_ok=True)
    c = D.counties()
    rows = df[df.t == t_now].set_index("fips").reindex(c.fips).reset_index()
    rows["t"] = t_now
    det = D.detections()
    now = week_of(t_now)
    fc = {}
    for tg in TARGETS:
        now_p = predict(ms_now[tg], rows, tg, df)
        p = now_p.published.to_numpy()
        deltas = {g: p - predict(ms_now[tg], quiet(rows, g), tg, df).published.to_numpy() for g in GROUPS}
        rank = pd.Series(p).rank(pct=True).to_numpy()
        fc[tg] = {"p": _fmt_pct(p), "rank": np.round(rank * 1000).astype(int).tolist(),
                  "delta": {g: np.round(v * 10000).astype(int).tolist() for g, v in deltas.items()},
                  "gbm": _fmt_pct(now_p.gbm.to_numpy()), "hawkes": _fmt_pct(now_p.hawkes.to_numpy()),
                  "seasonal": _fmt_pct(now_p.seasonal.to_numpy()), "persistence": _fmt_pct(now_p.persistence.to_numpy())}

    # facts behind the reasons (read by the page to write sentences)
    recent = det[(det.date < now) & (det.date >= now - pd.Timedelta(weeks=4))].merge(c[["fips", "lon", "lat", "name", "state"]], on="fips")
    lon, lat = c.lon.to_numpy(), c.lat.to_numpy()
    nearest = []
    for i in range(len(c)):
        if recent.empty:
            nearest.append(None)
            continue
        d = np.hypot((recent.lon.to_numpy() - lon[i]) * np.cos(np.radians(lat[i])), recent.lat.to_numpy() - lat[i]) * 111.2
        j = int(d.argmin())
        r = recent.iloc[j]
        nearest.append([round(float(d[j])), round(float(bearing(lon[i], lat[i], r.lon, r.lat))) if d[j] > 1 else -1,
                        r.kind, r.fips, str(r.date.date())])
    facts = {
        # missing values: -1 for counts, -99 for temperatures (the page ignores both)
        k: rows[k].fillna(-99 if k in ("tmean", "flyway_north_tmin") else -1).round(2).tolist() for k in [
            "r100_wild_4w", "r100_poultry_4w", "r300_wild_4w", "r300_poultry_4w", "north_wild_2w", "north_poultry_2w",
            "south_wild_2w", "south_poultry_2w", "own_wild_52w", "own_poultry_52w", "since_wild", "since_poultry",
            "flyway_wild_2w", "flyway_poultry_2w", "tmean", "flyway_north_tmin", "state_dairy_8w"]
    }
    facts["poultry_usd"] = np.round(rows.merge(D.poultry_density(), on="fips", how="left").poultry_usd.fillna(-1) / 1e6, 2).tolist()
    facts["nearest"] = nearest
    data_through = str(det.date.max().date())
    (WEB / "forecast.json").write_text(json.dumps({
        "week": str(now.date()), "until": str((now + pd.Timedelta(weeks=H) - pd.Timedelta(days=1)).date()),
        "data_through": data_through, "generated": pd.Timestamp.now("UTC").isoformat(timespec="minutes"),
        "targets": TARGETS, "forecast": fc, "facts": facts,
        "flyway_season": flyway_season(df, t_now),
    }, separators=(",", ":")))

    # replay: the last REPLAY_WEEKS weeks of stored forecasts, with the detections that arrived each week
    weeks = []
    for k in range(REPLAY_WEEKS, 0, -1):  # the weeks before this one
        wk = now - pd.Timedelta(weeks=k)
        f = load_week(wk)
        if f is None:
            continue
        d = det[(det.date >= wk) & (det.date < wk + pd.Timedelta(weeks=1))]
        entry = {"week": str(wk.date()), "detections": [[r.fips, r.kind, str(r.date.date())] for r in d.itertuples()]}
        for tg in TARGETS:
            g = f[f.target == tg].set_index("fips").reindex(c.fips)
            entry[tg] = _fmt_pct(g.published.fillna(0).to_numpy())
        weeks.append(entry)
    (WEB / "weeks.json").write_text(json.dumps(weeks, separators=(",", ":")))

    card_path = D.ROOT / "reports" / "scorecard.json"
    card = json.loads(card_path.read_text()) if card_path.exists() else {}
    card["live"] = {"since": str(launch.date()), "weeks": live_scores(df, launch)}
    (WEB / "scorecard.json").write_text(json.dumps(card, separators=(",", ":")))
    print(f"exported week {now.date()} (data through {data_through}); replay weeks {len(weeks)}")


def flyway_season(df: pd.DataFrame, t: int) -> dict:
    """Share of each flyway's counties with a flock / any detection in the same 4 weeks of earlier years."""
    out = {}
    lab = df[df.y_any.notna()]
    fw = {0: "Pacific", 1: "Central", 2: "Mississippi", 3: "Atlantic"}
    for tg in TARGETS:
        rates = {}
        for code, name in fw.items():
            vals = [lab[(lab.t == t - 52 * y) & (lab.flyway_code == code)][tg].mean() for y in range(1, 5) if t - 52 * y >= 0]
            vals = [v for v in vals if not np.isnan(v)]
            rates[name] = round(float(np.mean(vals)), 4) if vals else None
        out[tg] = rates
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", action="store_true", help="as-of forecasts for the last replay weeks that have no stored file")
    ap.add_argument("--launch", default="2026-11-30", help="first live week (forecasts before it are backtest, not live)")
    a = ap.parse_args()
    df = build()
    t_now = int(df.t.max())
    launch = pd.Timestamp(a.launch)
    if a.backfill:
        for t in range(t_now - REPLAY_WEEKS, t_now):
            if load_week(week_of(t)) is None:
                rows = df[df.t == t]
                preds = {tg: predict(fit_as_of(df, t, tg), rows, tg, df) for tg in TARGETS}
                print("backfilled", save_week(t, rows, preds).name, flush=True)
    rows = df[df.t == t_now]
    ms_now = {tg: fit_as_of(df, t_now, tg) for tg in TARGETS}
    save_week(t_now, rows, {tg: predict(ms_now[tg], rows, tg, df) for tg in TARGETS})
    export(df, t_now, ms_now, launch)


if __name__ == "__main__":
    main()
