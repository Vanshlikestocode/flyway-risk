"""Weekly mean and minimum temperature per state (at the state's county-weighted centre), from Open-Meteo.

  python -m flyway.weather            # top up the last weeks (weekly refresh)
  python -m flyway.weather --history  # full 2021-12 onward history (once)

Weeks start on Monday. Stored in store/weather_weekly.csv (committed; about 13k rows).
"""

from __future__ import annotations

import argparse
import time

import pandas as pd
import requests

from .data import STORE, counties

ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
FORECAST = "https://api.open-meteo.com/v1/forecast"
PATH = STORE / "weather_weekly.csv"


def state_points() -> pd.DataFrame:
    c = counties()
    c = c.assign(wlon=c.lon * c.km2, wlat=c.lat * c.km2)
    g = c.groupby("state")[["wlon", "wlat", "km2"]].sum()
    return pd.DataFrame({"lon": g.wlon / g.km2, "lat": g.wlat / g.km2}).round(3).reset_index()


def _get(url: str, pts: pd.DataFrame, **params) -> list[dict]:
    q = {"latitude": ",".join(map(str, pts.lat)), "longitude": ",".join(map(str, pts.lon)),
         "daily": "temperature_2m_mean,temperature_2m_min", "timezone": "UTC", **params}
    for attempt in range(5):
        r = requests.get(url, params=q, timeout=180)
        if r.status_code == 429:
            time.sleep(60 * (attempt + 1))
            continue
        r.raise_for_status()
        js = r.json()
        return js if isinstance(js, list) else [js]
    r.raise_for_status()
    return []


def _weekly(pts: pd.DataFrame, js: list[dict]) -> pd.DataFrame:
    frames = []
    for st, j in zip(pts.state, js):
        d = pd.DataFrame({"date": pd.to_datetime(j["daily"]["time"]), "tmean": j["daily"]["temperature_2m_mean"],
                          "tmin": j["daily"]["temperature_2m_min"]}).dropna()
        d["week"] = d.date - pd.to_timedelta(d.date.dt.dayofweek, unit="D")
        w = d.groupby("week").agg(tmean=("tmean", "mean"), tmin=("tmin", "min"), n=("tmean", "size")).reset_index()
        frames.append(w[w.n >= 5].assign(state=st).drop(columns="n"))  # partial weeks are dropped
    return pd.concat(frames, ignore_index=True)


def history(start: str = "2021-11-29") -> pd.DataFrame:
    pts = state_points()
    end = (pd.Timestamp.today().normalize() - pd.Timedelta(days=6)).date().isoformat()
    out = []
    for i in range(0, len(pts), 5):  # small batches keep each request under the free tier's weight limit
        chunk = pts.iloc[i:i + 5]
        out.append(_weekly(chunk, _get(ARCHIVE, chunk, start_date=start, end_date=end)))
        print(f"  {i + len(chunk)}/{len(pts)} states", flush=True)
        time.sleep(3)
    return pd.concat(out, ignore_index=True)


def top_up(df: pd.DataFrame) -> pd.DataFrame:
    pts = state_points()
    recent = _weekly(pts, _get(FORECAST, pts, past_days=35, forecast_days=1))
    keep = df[~df.set_index(["state", "week"]).index.isin(recent.set_index(["state", "week"]).index)]
    return pd.concat([keep, recent], ignore_index=True)


def load() -> pd.DataFrame:
    return pd.read_csv(PATH, parse_dates=["week"], dtype={"state": str})


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--history", action="store_true")
    a = ap.parse_args()
    STORE.mkdir(exist_ok=True)
    df = history() if a.history else top_up(load())
    df = df.sort_values(["state", "week"]).round({"tmean": 2, "tmin": 2})
    df.to_csv(PATH, index=False)
    print(f"weather: {len(df)} state-weeks, last week {df.week.max().date()}")


if __name__ == "__main__":
    main()
