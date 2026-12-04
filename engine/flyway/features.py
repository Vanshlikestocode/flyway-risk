"""County-week panel: features known before each Monday, and what happened in the 4 weeks after it.

Row (t, c) = forecast issued on Monday t for county c. Features use detections known before t only;
labels count detections dated in [t, t + 28 days).
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import cache

import numpy as np
import pandas as pd
from scipy import sparse

from . import data as D

H = 4  # forecast horizon in weeks
START = pd.Timestamp("2022-01-03")  # first Monday of the APHIS record
KINDS = ("wild", "poultry")


@dataclass
class Panel:
    weeks: pd.DatetimeIndex  # Mondays
    fips: np.ndarray
    C: dict[str, np.ndarray]  # kind -> [week, county] detection counts
    dist: np.ndarray  # [county, county] km (float32)
    dlat: np.ndarray  # [county, county] lat(source) - lat(target), degrees
    same_fw: np.ndarray  # [county, county] bool


def mondays(end: pd.Timestamp | None = None) -> pd.DatetimeIndex:
    end = end or pd.Timestamp.today().normalize()
    return pd.date_range(START, end, freq="W-MON")


def haversine(lon1, lat1, lon2, lat2) -> np.ndarray:
    lon1, lat1, lon2, lat2 = map(np.radians, (lon1, lat1, lon2, lat2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return 6371.0 * 2 * np.arcsin(np.sqrt(np.clip(a, 0, 1)))


def bearing(lon1, lat1, lon2, lat2) -> np.ndarray:
    """Compass bearing in degrees from point 1 to point 2."""
    lon1, lat1, lon2, lat2 = map(np.radians, (lon1, lat1, lon2, lat2))
    y = np.sin(lon2 - lon1) * np.cos(lat2)
    x = np.cos(lat1) * np.sin(lat2) - np.sin(lat1) * np.cos(lat2) * np.cos(lon2 - lon1)
    return (np.degrees(np.arctan2(y, x)) + 360) % 360


@cache
def panel(end: str | None = None) -> Panel:
    c = D.counties()
    det = D.detections()
    weeks = mondays(pd.Timestamp(end) if end else None)
    idx = {f: i for i, f in enumerate(c.fips)}
    C = {}
    for k in KINDS:
        d = det[(det.kind == k) & det.fips.isin(idx)]
        wi = ((d.date - START).dt.days // 7).to_numpy()
        ok = (wi >= 0) & (wi < len(weeks))
        m = np.zeros((len(weeks), len(c)), dtype=np.float32)
        np.add.at(m, (wi[ok], d.fips[ok].map(idx).to_numpy()), 1)
        C[k] = m
    lon, lat = c.lon.to_numpy(), c.lat.to_numpy()
    dist = haversine(lon[:, None], lat[:, None], lon[None, :], lat[None, :]).astype(np.float32)
    dlat = (lat[None, :] - lat[:, None]).astype(np.float32)  # [target, source]: positive = source is north
    fw = c.flyway.to_numpy()
    return Panel(weeks, c.fips.to_numpy(), C, dist, dlat, fw[:, None] == fw[None, :])


def _window(M: np.ndarray, t: int, lo: int, hi: int) -> np.ndarray:
    """Sum of rows [t - hi, t - lo) for every t (weeks strictly before t), via cumulative sums."""
    cs = np.vstack([np.zeros((1, M.shape[1]), M.dtype), np.cumsum(M, axis=0)])
    a = np.clip(np.arange(t) - hi, 0, None)
    b = np.clip(np.arange(t) - lo, 0, None)
    return cs[b] - cs[a]


def _rings(p: Panel) -> dict[str, sparse.csr_matrix]:
    d, up = p.dist, p.dlat
    rings = {
        "r100": (d > 0) & (d <= 100),
        "r300": (d > 100) & (d <= 300),
        # along the same flyway, 300-900 km away, split by whether the source lies north or south of the target
        "north": p.same_fw & (d > 300) & (d <= 900) & (up > 1.5),
        "south": p.same_fw & (d > 300) & (d <= 900) & (up < -1.5),
    }
    return {k: sparse.csr_matrix(v.astype(np.float32)) for k, v in rings.items()}


def _weeks_since(M: np.ndarray) -> np.ndarray:
    """Weeks since the last detection strictly before each week (capped at 260)."""
    out = np.full(M.shape, 260, dtype=np.float32)
    last = np.full(M.shape[1], -10_000)
    for t in range(M.shape[0]):
        out[t] = np.minimum(t - last, 260)
        last = np.where(M[t] > 0, t, last)
    return out


def _nearest(p: Panel, recent: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Distance (km) to the nearest county with a detection in `recent` [week, county] > 0, and its index."""
    T, N = recent.shape
    dist = np.full((T, N), 3000, dtype=np.float32)
    src = np.full((T, N), -1, dtype=np.int32)
    for t in range(T):
        s = np.flatnonzero(recent[t] > 0)
        if len(s):
            sub = p.dist[:, s]
            j = sub.argmin(axis=1)
            dist[t] = np.minimum(sub[np.arange(N), j], 3000)
            src[t] = s[j]
    return dist, src


def _weather(weeks: pd.DatetimeIndex) -> pd.DataFrame:
    try:
        from .weather import load
        w = load()
    except FileNotFoundError:
        return pd.DataFrame(columns=["state", "week", "tmean", "tmin"])
    return w


@cache
def build(end: str | None = None) -> pd.DataFrame:
    """The full county-week table (features + labels; labels are NaN where the 4 weeks are not over)."""
    p = panel(end)
    c = D.counties()
    T, N = len(p.weeks), len(p.fips)
    f: dict[str, np.ndarray] = {}
    rings = _rings(p)
    for k in KINDS:
        M = p.C[k]
        for lo, hi, name in [(0, 1, "1w"), (0, 4, "4w"), (0, 13, "13w"), (0, 52, "52w")]:
            f[f"own_{k}_{name}"] = _window(M, T, lo, hi)
        f[f"since_{k}"] = _weeks_since(M)
        w2, w4 = _window(M, T, 0, 2), _window(M, T, 0, 4)
        for r, R in rings.items():
            if r in ("north", "south"):
                f[f"{r}_{k}_2w"] = np.asarray((R @ w2.T).T)
            else:
                f[f"{r}_{k}_1w"] = np.asarray((R @ _window(M, T, 0, 1).T).T)
                f[f"{r}_{k}_4w"] = np.asarray((R @ w4.T).T)
        # same season in earlier years: weeks t-52y-2 .. t-52y+6 for y = 1..4 (all strictly in the past)
        prior = np.zeros((T, N), np.float32)
        cs = np.vstack([np.zeros((1, N), np.float32), np.cumsum(M, axis=0)])
        for y in range(1, 5):
            a = np.clip(np.arange(T) - 52 * y - 2, 0, T)
            b = np.clip(np.arange(T) - 52 * y + 6, 0, np.arange(T))  # never past t
            prior += np.where((b > a)[:, None], cs[b] - cs[a], 0)
        f[f"season_{k}_prior"] = prior
        fw_tot = pd.DataFrame(w2.T).groupby(c.flyway.to_numpy()).transform("sum").to_numpy().T
        f[f"flyway_{k}_2w"] = fw_tot
        f[f"nation_{k}_4w"] = np.repeat(w4.sum(axis=1, keepdims=True), N, axis=1)
    any2 = _window(p.C["wild"] + p.C["poultry"], T, 0, 2)
    f["nearest_km_2w"], _ = _nearest(p, any2)
    f["nearest_poultry_km_4w"], _ = _nearest(p, _window(p.C["poultry"], T, 0, 4))

    # livestock herds (state-level only)
    ls = D.livestock()
    lw = ((ls.date - START).dt.days // 7).to_numpy()
    st_idx = {s: i for i, s in enumerate(sorted(c.state.unique()))}
    L = np.zeros((T, len(st_idx)), np.float32)
    ok = (lw >= 0) & (lw < T) & ls.state.isin(st_idx).to_numpy()
    np.add.at(L, (lw[ok], ls.state[ok].map(st_idx).to_numpy()), 1)
    f["state_dairy_8w"] = _window(L, T, 0, 8)[:, c.state.map(st_idx).to_numpy()]

    df = pd.DataFrame({k: v.ravel() for k, v in f.items()})
    df.insert(0, "t", np.repeat(np.arange(T), N))
    df.insert(1, "fips", np.tile(p.fips, T))
    woy = np.repeat(p.weeks.isocalendar().week.to_numpy(dtype=float), N)
    df["season_sin"], df["season_cos"] = np.sin(2 * np.pi * woy / 52.18), np.cos(2 * np.pi * woy / 52.18)
    static = c[["fips", "lon", "lat", "km2", "flyway", "state"]].merge(D.poultry_density(), on="fips", how="left")
    static["log_poultry_usd"] = np.log1p(static.poultry_usd)
    static["log_farms"] = np.log1p(static.farms)
    static["log_km2"] = np.log(static.km2)
    static["flyway_code"] = static.flyway.map({"Pacific": 0, "Central": 1, "Mississippi": 2, "Atlantic": 3})
    df = df.merge(static[["fips", "state", "lon", "lat", "log_poultry_usd", "poultry_withheld", "log_farms", "log_km2", "flyway_code"]],
                  on="fips", how="left")

    # weather: the state's last full week before t, its change over two weeks, and the flyway's northern states
    w = _weather(p.weeks)
    if len(w):
        w = w.assign(t=((w.week - START).dt.days // 7) + 1)  # week w is known at the next Monday
        w = w.sort_values(["state", "t"])
        w["tmean_d2"] = w.groupby("state").tmean.diff(2)
        df = df.merge(w[["state", "t", "tmean", "tmin", "tmean_d2"]], on=["state", "t"], how="left")
        cs = c.assign(fw=c.flyway).groupby("state").agg(lat=("lat", "mean"), fw=("fw", "first")).reset_index()
        north = w.merge(cs, on="state")
        north = north[north.lat > 42].groupby(["fw", "t"]).tmin.mean().rename("flyway_north_tmin").reset_index()
        df["fw"] = df.flyway_code.map({0: "Pacific", 1: "Central", 2: "Mississippi", 3: "Atlantic"})
        df = df.merge(north, on=["fw", "t"], how="left").drop(columns="fw")

    # labels
    for k in KINDS:
        fut = np.full((T, N), np.nan, np.float32)
        M = p.C[k]
        cs = np.vstack([np.zeros((1, N), np.float32), np.cumsum(M, axis=0)])
        # the last week is still running and APHIS posts with a lag of days, so a window counts as over
        # only once a full extra week has passed
        for t in range(T - H - 1):
            fut[t] = cs[t + H] - cs[t]
        df[f"y_{k}"] = (fut.ravel() > 0).astype(float)
        df.loc[np.isnan(fut.ravel()), f"y_{k}"] = np.nan
    df["y_any"] = np.fmax(df.y_wild, df.y_poultry)
    df.loc[df.y_wild.isna(), "y_any"] = np.nan
    df = df.sort_values(["t", "fips"]).reset_index(drop=True)
    num = df.select_dtypes("float64").columns
    df[num] = df[num].astype(np.float32)  # halves the frame (~800k rows); float32 is plenty for counts and rates
    return df



def feature_cols(df: pd.DataFrame) -> list[str]:
    skip = {"t", "fips", "state", "y_wild", "y_poultry", "y_any"}
    return [k for k in df.columns if k not in skip]
