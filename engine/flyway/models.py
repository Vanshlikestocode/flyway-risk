"""Four forecasters of P(at least one detection in the county within 4 weeks).

- gbm:         gradient boosting on the space-time features (the published forecast)
- hawkes:      discrete-time self-exciting point process: seasonal background x poultry density, plus
               excitation from recent detections that decays with distance and time
- persistence: "same as last month": how often a county with / without a detection in the past 4 weeks
               had one in the next 4 (learned from training rows)
- seasonal:    the county's own record in the same weeks of earlier years, shrunk towards its flyway's
- published:   a logistic blend of gbm, persistence, seasonal and hawkes, fitted only on earlier forecasts whose outcome was known

Each has fit(train_df, target) -> model and predict(model, df) -> probabilities.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.optimize import minimize
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression

from .features import KINDS, feature_cols, panel

EPS = 1e-6


# ---------- gradient boosting ----------

NEG_KEEP = 0.15  # share of no-detection rows kept for fitting; they are re-weighted so probabilities stay calibrated


def subsample(train: pd.DataFrame, target: str, seed: int = 0) -> tuple[pd.DataFrame, np.ndarray]:
    y = train[target].to_numpy()
    keep = (y > 0) | (np.random.default_rng(seed).random(len(y)) < NEG_KEEP)
    sub = train[keep]
    return sub, np.where(sub[target].to_numpy() > 0, 1.0, 1 / NEG_KEEP)


def fit_gbm(train: pd.DataFrame, target: str, seed: int = 0) -> HistGradientBoostingClassifier:
    train, w = subsample(train, target, seed)
    cols = feature_cols(train)
    m = HistGradientBoostingClassifier(
        max_iter=300, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=200, l2_regularization=1.0,
        categorical_features=[cols.index("flyway_code")], random_state=seed,
    )
    m.fit(train[cols].to_numpy(np.float32), train[target].to_numpy(), sample_weight=w)
    m.cols_ = cols
    return m


def predict_gbm(m, df: pd.DataFrame) -> np.ndarray:
    return m.predict_proba(df[m.cols_].to_numpy(np.float32))[:, 1]


# ---------- self-exciting (Hawkes) ----------

SIGMAS = (50.0, 150.0, 400.0)  # spatial kernel length scales (km), chosen by likelihood
BETAS = (0.3, 0.8)  # weekly decay rates of excitation
LAGS = 8


def excitation(sigma: float, beta: float, end: str | None = None) -> dict[str, np.ndarray]:
    """E_k[t, c] = sum_{l=1..LAGS} exp(-beta (l-1)) sum_c' exp(-d(c,c')/sigma) C_k[t-l, c']."""
    p = panel(end)
    K = np.exp(-p.dist / sigma).astype(np.float32)
    out = {}
    for k in KINDS:
        M = p.C[k]
        T = M.shape[0]
        lagged = np.zeros_like(M)
        for lag in range(1, LAGS + 1):
            lagged[lag:] += np.exp(-beta * (lag - 1)) * M[:-lag]
        out[k] = (lagged @ K.T).astype(np.float32)  # [t, target]
        assert out[k].shape == (T, M.shape[1])
    return out


_EXC: dict[tuple, dict] = {}


def _exc(sigma, beta, end):
    key = (sigma, beta, end)
    if key not in _EXC:
        _EXC[key] = excitation(sigma, beta, end)
    return _EXC[key]


def _hawkes_design(df: pd.DataFrame, sigma: float, beta: float, end: str | None):
    E = _exc(sigma, beta, end)
    p = panel(end)
    col = pd.Index(p.fips).get_indexer(df.fips)
    t = df.t.to_numpy()
    ex = np.column_stack([E[k][t, col] for k in KINDS])
    bg = np.column_stack([np.ones(len(df)), df.season_sin, df.season_cos, df.log_poultry_usd.fillna(0) / 10,
                          df.poultry_withheld.fillna(0), df.log_km2 / 10])  # 64 counties have no census row
    return bg, ex


def _nll(theta, bg, ex, y, w):
    """Weighted mean negative log-likelihood of 'any event in 4 weeks' under a Poisson intensity, and its gradient."""
    nb = bg.shape[1]
    b, a = theta[:nb], np.exp(theta[nb:])
    mu = np.exp(np.clip(bg @ b, -30, 5))
    lam = mu + ex @ a  # weekly intensity
    e = np.exp(-4 * lam)
    p = np.clip(1 - e, EPS, 1)
    nll = -(w * (y * np.log(p) - (1 - y) * 4 * lam)).sum() / w.sum()
    dl = -w * (y * 4 * e / p - (1 - y) * 4) / w.sum()  # d nll / d lambda
    grad = np.concatenate([bg.T @ (dl * mu), (ex.T @ dl) * a])
    return nll, grad


def fit_hawkes(train: pd.DataFrame, target: str, end: str | None = None) -> dict:
    train, w = subsample(train, target)
    y = train[target].to_numpy()
    best = None
    for s in SIGMAS:
        for be in BETAS:
            bg, ex = _hawkes_design(train, s, be, end)
            x0 = np.concatenate([[np.log(max(y.mean(), 1e-4) / 4)], np.zeros(bg.shape[1] - 1), np.full(ex.shape[1], -6.0)])
            r = minimize(_nll, x0, args=(bg, ex, y, w), jac=True, method="L-BFGS-B", options={"maxiter": 500})
            if best is None or r.fun < best["nll"]:
                best = {"sigma": s, "beta": be, "theta": r.x, "nll": r.fun, "nb": bg.shape[1]}
    return best | {"end": end}


def hawkes_parts(m: dict, df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """Weekly background intensity and excitation intensity (per kind) for each row."""
    bg, ex = _hawkes_design(df, m["sigma"], m["beta"], m["end"])
    b, a = m["theta"][: m["nb"]], np.exp(m["theta"][m["nb"]:])
    return np.exp(np.clip(bg @ b, -30, 5)), ex * a


def predict_hawkes(m: dict, df: pd.DataFrame) -> np.ndarray:
    mu, ex = hawkes_parts(m, df)
    return 1 - np.exp(-4 * (mu + ex.sum(axis=1)))


# ---------- baselines ----------

def _own4(df: pd.DataFrame, target: str) -> np.ndarray:
    if target == "y_any":
        return (df.own_wild_4w + df.own_poultry_4w).to_numpy() > 0
    return df[f"own_{target[2:]}_4w"].to_numpy() > 0


def fit_persistence(train: pd.DataFrame, target: str) -> dict:
    had = _own4(train, target)
    y = train[target].to_numpy()
    return {"p1": (y[had].sum() + 1) / (had.sum() + 2), "p0": (y[~had].sum() + 1) / ((~had).sum() + 2)}


def predict_persistence(m: dict, df: pd.DataFrame, target: str) -> np.ndarray:
    return np.where(_own4(df, target), m["p1"], m["p0"])


_LAB: dict = {}


def _labels(full: pd.DataFrame, target: str) -> pd.DataFrame:
    """[t, fips] label table, cached per frame and target (the pivot is the costly part)."""
    key = (id(full), len(full), target)
    if key not in _LAB:
        _LAB[key] = full.pivot(index="t", columns="fips", values=target)
    return _LAB[key]


def fit_seasonal(train: pd.DataFrame, target: str) -> dict:
    """Flyway-by-week-of-year rates from training rows: the prior the county record is shrunk towards."""
    woy = np.round(np.arctan2(train.season_sin, train.season_cos) / (2 * np.pi) * 52.18) % 52
    g = train.assign(woy=woy).groupby(["flyway_code", "woy"])[target].mean()
    return {"rate": g, "global": train[target].mean(), "m": 6.0}


def predict_seasonal(m: dict, df: pd.DataFrame, target: str, full: pd.DataFrame) -> np.ndarray:
    """County's share of the same 4-week window (±1 week) in each earlier year with a finished label."""
    woy = np.round(np.arctan2(df.season_sin, df.season_cos) / (2 * np.pi) * 52.18) % 52
    prior = m["rate"].reindex(pd.MultiIndex.from_arrays([df.flyway_code, woy])).fillna(m["global"]).to_numpy()
    lab = _labels(full, target)
    col = lab.columns.get_indexer(df.fips)
    L = lab.to_numpy()
    t0 = df.t.to_numpy()
    s = np.zeros(len(df))
    n = np.zeros(len(df))
    for y in range(1, 5):
        for dt in (-1, 0, 1):
            tt = t0 - 52 * y + dt
            # only windows that had finished before t0 (t + 4 weeks + a week of posting lag)
            ok = (tt >= 0) & (tt + 5 <= t0)
            v = np.full(len(df), np.nan)
            v[ok] = L[tt[ok], col[ok]]
            good = ~np.isnan(v)
            s[good] += v[good]
            n[good] += 1
    return (s + m["m"] * prior) / (n + m["m"])


# ---------- published blend ----------

STACK = ("gbm", "persistence", "seasonal", "hawkes")


def _logit(p) -> np.ndarray:
    p = np.clip(np.asarray(p, dtype=float), 1e-4, 1 - 1e-4)
    return np.log(p / (1 - p))


def fit_stack(pred: pd.DataFrame, y) -> dict:
    """Logistic regression on the logits of earlier as-of forecasts; stored as plain numbers."""
    X = np.column_stack([_logit(pred[m]) for m in STACK])
    lr = LogisticRegression(C=1.0, max_iter=500).fit(X, np.asarray(y) > 0)
    return {"inputs": list(STACK), "coef": lr.coef_[0].round(6).tolist(), "intercept": round(float(lr.intercept_[0]), 6)}


def predict_stack(m: dict, pred: pd.DataFrame) -> np.ndarray:
    z = m["intercept"] + sum(c * _logit(pred[k]) for k, c in zip(m["inputs"], m["coef"]))
    return 1 / (1 + np.exp(-z))
