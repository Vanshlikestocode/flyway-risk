"""Engine checks: county matching, flyways, no look-ahead in features or training, model maths, scoring."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest
from flyway import backtest as B
from flyway import data as D
from flyway import models as Mo
from flyway.features import KINDS, H, _window, bearing, haversine
from scipy.optimize import check_grad

HAVE_RAW = (D.RAW / "wild_birds.csv").exists() and (D.RAW / "counties-10m.json").exists()
needs_raw = pytest.mark.skipif(not HAVE_RAW, reason="run `python -m flyway.fetch --static` first")


def test_norm_and_flyway_split():
    assert D.norm("St. Clair County") == D.norm("Saint Clair") == "stclair"
    assert D.norm("Doña Ana") == "donaana"
    assert D.flyway_of("MT", -114) == "Pacific" and D.flyway_of("MT", -105) == "Central"
    assert D.flyway_of("MN", -94) == "Mississippi" and D.flyway_of("NY", -75) == "Atlantic"


def test_window_is_strictly_before_t():
    M = np.arange(10, dtype=np.float32)[:, None]  # week w has value w
    w = _window(M, 10, 0, 2)  # sum of weeks t-2, t-1
    assert w[0, 0] == 0 and w[1, 0] == 0 and w[2, 0] == 0 + 1 and w[5, 0] == 3 + 4


def test_geometry_helpers():
    assert haversine(-90, 40, -90, 41) == pytest.approx(111.2, abs=0.5)
    assert bearing(-90, 40, -90, 45) == pytest.approx(0, abs=0.5)
    assert bearing(-90, 40, -85, 40) == pytest.approx(90, abs=2)


def test_hawkes_gradient_matches_numeric():
    rng = np.random.default_rng(0)
    bg, ex = rng.normal(size=(400, 3)) * 0.3, rng.exponential(size=(400, 2))
    y, w = (rng.random(400) < 0.2).astype(float), rng.choice([1.0, 5.0], 400)
    th = np.array([-2, 0.1, 0.2, -1, -2.0])
    err = check_grad(lambda t: Mo._nll(t, bg, ex, y, w)[0], lambda t: Mo._nll(t, bg, ex, y, w)[1], th)
    assert err < 1e-5


def test_subsample_keeps_positives_and_reweights():
    df = pd.DataFrame({"y": [1.0] * 50 + [0.0] * 5000})
    sub, w = Mo.subsample(df, "y")
    assert (sub.y == 1).sum() == 50
    assert w[sub.y.to_numpy() == 0].sum() == pytest.approx(5000, rel=0.1)  # weighted negatives ~ all negatives


def test_scoring_helpers():
    p = np.array([0.9, 0.1, 0.1, 0.1])
    y = np.array([1.0, 0.0, 0.0, 0.0])
    assert B.brier(p, y) == pytest.approx((0.01 + 3 * 0.01) / 4)
    t = np.zeros(4, int)
    assert B.capture(p, y, t, top=0.25) == 1.0
    assert B.capture(1 - p, y, t, top=0.25) == 0.0


@needs_raw
def test_most_detections_find_a_county():
    d = D.detections()
    assert d.attrs["unmatched"] / d.attrs["total"] < 0.01
    assert set(d.kind) == {"wild", "poultry"}
    assert d.date.min() >= pd.Timestamp("2022-01-01")
    c = D.counties()
    assert len(c) > 3100 and c.fips.is_unique


@needs_raw
def test_features_and_labels_line_up_without_look_ahead():
    from flyway.features import build, panel

    df = build()
    p = panel()
    T, N = len(p.weeks), len(p.fips)
    assert len(df) == T * N
    t = 120
    rows = df[df.t == t].set_index("fips").loc[p.fips]
    for k in KINDS:
        assert np.allclose(rows[f"own_{k}_1w"], p.C[k][t - 1])  # last week only, never week t
        fut = p.C[k][t:t + H].sum(axis=0) > 0
        assert np.array_equal(rows[f"y_{k}"].to_numpy() > 0, fut)
    # the last H + 1 weeks have no label yet (window not over, plus a week of posting lag)
    assert df[df.t >= T - H - 1].y_any.isna().all()
    assert df[df.t == T - H - 2].y_any.notna().all()


@needs_raw
def test_training_rows_were_known_at_the_forecast_date():
    from flyway.features import build

    df = build()
    tr = 150
    train = B.known_by(df, tr)
    # a row's outcome window [t, t+H) plus a posting week must end by tr
    assert (train.t + H + 1 <= tr).all()


def test_blend_uses_only_outcomes_known_before_each_block():
    from flyway.backtest import blend
    from flyway.features import H
    rng = np.random.default_rng(1)
    n_t, n_c = 80, 200
    t = np.repeat(np.arange(n_t), n_c)
    g = rng.uniform(0.001, 0.3, len(t))
    pred = pd.DataFrame({"t": t, "target": "y_any", "gbm": g, "persistence": 0.05, "seasonal": 0.04, "hawkes": 0.03,
                         "y": (rng.random(len(t)) < g).astype(float)})
    pub, final = blend(pred, 0, n_t - 1, 4)
    assert np.allclose(pub[pred.t < 32], pred.gbm[pred.t < 32])  # raw gbm until 26 known weeks
    assert final["y_any"]["coef"][0] > 0.5
    tr = 60
    changed = pred.copy()
    changed.loc[changed.t >= tr - H, "y"] = 1 - changed.loc[changed.t >= tr - H, "y"]  # flip outcomes not yet known at tr
    pub2, _ = blend(changed, 0, n_t - 1, 4)
    blk = (pred.t >= tr) & (pred.t < tr + 4)
    assert np.allclose(pub[blk], pub2[blk])
