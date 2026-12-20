import numpy as np
import pandas as pd
import pytest

from app.analytics import portfolio as pf


def idx(n):
    return pd.bdate_range("2020-01-01", periods=n)


def test_constant_return_metrics():
    r = pd.Series([0.001] * 252, index=idx(252))
    m = pf.metrics(r, 0.0)
    assert m["cagr"] == pytest.approx(1.001 ** 252 - 1)
    assert m["total_return"] == pytest.approx(1.001 ** 252 - 1)
    assert m["max_drawdown"] == pytest.approx(0.0)
    assert m["annualized_volatility"] == pytest.approx(0.0, abs=1e-12)


def test_max_drawdown():
    prices = pd.Series([100.0, 120, 60, 90])
    r = prices.pct_change().dropna()
    assert pf.metrics(r)["max_drawdown"] == pytest.approx(-0.5)


def test_drawdown_counts_first_day_loss():
    r = pd.Series([-0.1, 0.05])
    assert pf.metrics(r)["max_drawdown"] == pytest.approx(-0.1)


def test_sharpe_and_sortino():
    rng = np.random.default_rng(0)
    r = pd.Series(rng.normal(0.0005, 0.01, 1000))
    rf = 0.02
    m = pf.metrics(r, rf)
    ann = r.mean() * 252
    vol = r.std(ddof=1) * np.sqrt(252)
    assert m["sharpe"] == pytest.approx((ann - rf) / vol)
    rfd = (1 + rf) ** (1 / 252) - 1
    dd = np.sqrt(np.mean(np.minimum(r - rfd, 0) ** 2)) * np.sqrt(252)
    assert m["sortino"] == pytest.approx((ann - rf) / dd)


def test_beta_alpha():
    rng = np.random.default_rng(1)
    b = pd.Series(rng.normal(0.0004, 0.01, 500))
    p = 2 * b
    m = pf.metrics(p, 0.0, b)
    assert m["beta"] == pytest.approx(2.0)
    assert m["alpha"] == pytest.approx(0.0, abs=1e-12)


def test_buy_and_hold_equals_weighted_growth():
    rng = np.random.default_rng(2)
    R = pd.DataFrame(rng.normal(0.0005, 0.02, (300, 3)), index=idx(300))
    w = np.array([0.5, 0.3, 0.2])
    port = pf.portfolio_returns(R, w, "none")
    final = (w * (1 + R).prod().to_numpy()).sum()
    assert (1 + port).prod() == pytest.approx(final)


def test_daily_rebalance_is_weighted_sum():
    rng = np.random.default_rng(3)
    R = pd.DataFrame(rng.normal(0, 0.01, (50, 2)), index=idx(50))
    w = np.array([0.6, 0.4])
    assert pf.portfolio_returns(R, w, "daily").to_numpy() == pytest.approx(R.to_numpy() @ w)


def test_monthly_rebalance_resets_weights():
    # actif A double le 1er jour, B constant ; rééquilibrage au changement de mois
    dates = pd.to_datetime(["2024-01-30", "2024-01-31", "2024-02-01"])
    R = pd.DataFrame({"A": [1.0, 0.0, 0.10], "B": [0.0, 0.0, 0.0]}, index=dates)
    w = np.array([0.5, 0.5])
    p = pf.portfolio_returns(R, w, "monthly")
    # le 01/02 les poids sont revenus à 50/50 : rendement = 0.5 x 10 %
    assert p.iloc[2] == pytest.approx(0.05)
    p2 = pf.portfolio_returns(R, w, "none")
    # sans rééquilibrage, A pèse 2/3 : rendement = 2/3 x 10 %
    assert p2.iloc[2] == pytest.approx(0.10 * 2 / 3)


def test_min_variance_two_uncorrelated_assets():
    cov = np.diag([0.04, 0.01])
    mu = np.array([0.08, 0.05])
    w = pf.min_variance(mu, cov, pf._bounds(2, 0.0, 1.0))
    # w1 = var2 / (var1 + var2)
    assert w[0] == pytest.approx(0.01 / 0.05, abs=1e-5)


def test_max_sharpe_closed_form():
    cov = np.diag([0.04, 0.01])
    mu = np.array([0.10, 0.06])
    rf = 0.02
    w = pf.max_sharpe(mu, cov, rf, pf._bounds(2, 0.0, 1.0))
    raw = np.linalg.solve(cov, mu - rf)
    assert w == pytest.approx(raw / raw.sum(), abs=1e-4)


def test_bounds_respected_and_infeasible_detected():
    rng = np.random.default_rng(4)
    A = rng.normal(size=(4, 4))
    cov = A @ A.T / 10 + np.eye(4) * 0.01
    mu = np.array([0.1, 0.05, 0.07, 0.12])
    b = pf._bounds(4, 0.1, 0.4)
    for w in (pf.min_variance(mu, cov, b), pf.max_sharpe(mu, cov, 0.02, b)):
        assert w.sum() == pytest.approx(1.0)
        assert (w >= 0.1 - 1e-6).all() and (w <= 0.4 + 1e-6).all()
    with pytest.raises(ValueError):
        pf._bounds(4, 0.3, 1.0)


def test_frontier_monotonic():
    cov = np.array([[0.04, 0.006, 0.0], [0.006, 0.02, 0.004], [0.0, 0.004, 0.01]])
    mu = np.array([0.12, 0.08, 0.05])
    pts = pf.efficient_frontier(mu, cov, pf._bounds(3, 0.0, 1.0), 15)
    vols = [np.sqrt(w @ cov @ w) for w in pts]
    rets = [w @ mu for w in pts]
    assert all(np.diff(rets) >= -1e-9)
    assert all(np.diff(vols) >= -1e-6)
