"""Options & volatilité : chaînes d'options Yahoo Finance, surfaces, flux inhabituel, gamma, régime de volatilité.

Limites honnêtes (affichées dans l'interface) :
- Yahoo fournit un instantané différé (~15 min) de chaque contrat : volume CUMULÉ de la séance, open interest de
  la veille, bid/ask/dernier prix. Ce n'est pas le « tape » transaction par transaction (payant : OPRA, Cboe LiveVol…).
- La volatilité implicite est celle calculée par Yahoo ; les contrats sans bid ou à IV aberrante sont écartés.
- Gamma, delta et exposition des teneurs de marché sont calculés ici (Black-Scholes) : ce sont des estimations.
"""
from __future__ import annotations

import logging
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone

import pandas as pd
import yfinance as yf

from ..analytics import options as oa
from ..cache import cache
from ..providers import yahoo
from ..providers.base import ProviderError
from . import market

log = logging.getLogger(__name__)

SOURCE = "Yahoo Finance (chaînes d'options)"
CHAIN_TTL = 300
MAX_DAYS = 400
MAX_EXPIRIES = 18
MONEYNESS = [round(0.80 + 0.025 * i, 3) for i in range(17)]  # 80 % → 120 % du cours


def _clean(v) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def expirations(symbol: str) -> list[str]:
    def get():
        try:
            exps = list(yf.Ticker(symbol).options or [])
        except Exception as exc:
            raise ProviderError(f"Yahoo Finance : échéances d'options indisponibles pour {symbol} ({type(exc).__name__}).") from exc
        if not exps:
            raise ProviderError(f"Aucune option cotée trouvée pour {symbol} sur Yahoo Finance (essaie SPY, QQQ, AAPL, NVDA…).")
        return exps
    return cache.get_or_compute(f"optexp:{symbol}", 600, get)


def _rows(df: pd.DataFrame, kind: str) -> list[dict]:
    out = []
    for r in df.itertuples(index=False):
        k = _clean(r.strike)
        if k is None:
            continue
        lt = getattr(r, "lastTradeDate", None)
        out.append({
            "kind": kind, "contract": r.contractSymbol, "strike": k,
            "last": _clean(r.lastPrice), "bid": _clean(r.bid), "ask": _clean(r.ask),
            "volume": _clean(r.volume) or 0.0, "oi": _clean(r.openInterest) or 0.0,
            "iv": _clean(r.impliedVolatility), "itm": bool(r.inTheMoney),
            "last_trade": pd.Timestamp(lt).isoformat() if lt is not None and not pd.isna(lt) else None,
        })
    return out


def chain(symbol: str, exp: str) -> dict:
    def get():
        try:
            ch = yf.Ticker(symbol).option_chain(exp)
        except Exception as exc:
            raise ProviderError(f"Chaîne {symbol} {exp} indisponible ({type(exc).__name__}).") from exc
        u = ch.underlying or {}
        return {"exp": exp, "calls": _rows(ch.calls, "call"), "puts": _rows(ch.puts, "put"),
                "spot": _clean(u.get("regularMarketPrice")), "spot_time": u.get("regularMarketTime"),
                "currency": u.get("currency"), "name": u.get("longName") or u.get("shortName")}
    return cache.get_or_compute(f"optchain:{symbol}:{exp}", CHAIN_TTL, get)


def _pick_expiries(exps: list[str], now: datetime) -> list[str]:
    # Échéance considérée terminée après 16 h à New York (~21 h UTC) le jour même
    ok = [e for e in exps if datetime.fromisoformat(e).replace(hour=21, tzinfo=timezone.utc) > now
          and (date.fromisoformat(e) - now.date()).days <= MAX_DAYS]
    if len(ok) <= MAX_EXPIRIES:
        return ok
    head, rest = ok[:10], ok[10:]
    step = len(rest) / (MAX_EXPIRIES - 10)
    return head + [rest[int(i * step)] for i in range(MAX_EXPIRIES - 10)]


def _risk_free() -> tuple[float, str]:
    q = market.yahoo_quote("^IRX", "Bon du Trésor US 13 semaines")
    if q.price:
        return q.price / 100, "^IRX (T-bill 13 semaines, Yahoo)"
    return 0.04, "4 % par défaut (^IRX indisponible)"


def _valid_iv(o: dict) -> bool:
    """IV exploitable : contrat avec un bid (cotation active). Yahoo renvoie des IV de remplissage pour les contrats sans bid."""
    iv = o["iv"]
    return iv is not None and 0.01 < iv < 3 and (o["bid"] or 0) > 0


def analyze(symbol: str) -> dict:
    symbol = symbol.upper().strip()
    exps_all = expirations(symbol)
    now = datetime.now(timezone.utc)
    exps = _pick_expiries(exps_all, now)
    if not exps:
        raise ProviderError(f"Aucune échéance d'option à moins de {MAX_DAYS} jours pour {symbol}.")
    with ThreadPoolExecutor(max_workers=6) as ex:
        chains = []
        for e, res in zip(exps, ex.map(lambda e: _safe_chain(symbol, e), exps)):
            if res is not None:
                chains.append(res)
    if not chains:
        raise ProviderError(f"Yahoo Finance n'a renvoyé aucune chaîne d'options exploitable pour {symbol}.")
    spot = next((c["spot"] for c in chains if c["spot"]), None)
    if not spot:
        q = market.yahoo_quote(symbol)
        spot = q.price
    if not spot:
        raise ProviderError(f"Cours du sous-jacent {symbol} indisponible.")
    spot_time = next((c["spot_time"] for c in chains if c["spot_time"]), None)
    r, r_src = _risk_free()

    expiries, smiles, flow = [], {}, []
    iv_surface, gex_by_strike = [], {}
    strike_lo, strike_hi = spot * 0.8, spot * 1.2
    tot = {"call_vol": 0.0, "put_vol": 0.0, "call_oi": 0.0, "put_oi": 0.0, "call_prem": 0.0, "put_prem": 0.0}
    oi_rows = []  # (exp, strike, call_oi, put_oi)

    for c in chains:
        exp_dt = datetime.fromisoformat(c["exp"]).replace(hour=21, tzinfo=timezone.utc)  # ~16h New York
        T = max((exp_dt - now).total_seconds() / (365 * 86400), 1 / (365 * 24))
        days = (exp_dt.date() - now.date()).days
        calls, puts = c["calls"], c["puts"]
        # Volatilité ATM : moyenne call/put au strike le plus proche du cours
        strikes = sorted({o["strike"] for o in calls} & {o["strike"] for o in puts})
        atm_k = min(strikes, key=lambda k: abs(k - spot)) if strikes else None
        cmap = {o["strike"]: o for o in calls}
        pmap = {o["strike"]: o for o in puts}
        atm_iv, straddle = None, None
        if atm_k is not None:
            ivs = [o["iv"] for o in (cmap[atm_k], pmap[atm_k]) if _valid_iv(o)]
            atm_iv = sum(ivs) / len(ivs) if ivs else None
            mc = oa.mid(cmap[atm_k]["bid"], cmap[atm_k]["ask"], cmap[atm_k]["last"])
            mp = oa.mid(pmap[atm_k]["bid"], pmap[atm_k]["ask"], pmap[atm_k]["last"])
            straddle = (mc + mp) if mc and mp else None
        # Sourire : options hors de la monnaie (puts sous le cours, calls au-dessus), IV valides
        otm = sorted([o for o in puts if o["strike"] < spot and _valid_iv(o)] + [o for o in calls if o["strike"] >= spot and _valid_iv(o)],
                     key=lambda o: o["strike"])
        smile = [{"strike": o["strike"], "iv": o["iv"], "kind": o["kind"]} for o in otm if spot * 0.6 <= o["strike"] <= spot * 1.4]
        smiles[c["exp"]] = smile
        xs = [o["strike"] / spot for o in otm]
        ys = [o["iv"] for o in otm]
        iv_surface.append({"exp": c["exp"], "days": days, "iv": [oa.interp(xs, ys, m) for m in MONEYNESS]})
        # Skew 25 delta approché : IV put à 95 % / IV call à 105 %
        p95, c105 = oa.interp(xs, ys, 0.95), oa.interp(xs, ys, 1.05)

        cv = sum(o["volume"] for o in calls); pv = sum(o["volume"] for o in puts)
        coi = sum(o["oi"] for o in calls); poi = sum(o["oi"] for o in puts)
        for o in calls + puts:
            m = oa.mid(o["bid"], o["ask"], o["last"]) or 0.0
            prem = o["volume"] * m * 100
            tot["call_prem" if o["kind"] == "call" else "put_prem"] += prem
            iv = o["iv"] if _valid_iv(o) else atm_iv
            if iv and strike_lo * 0.95 <= o["strike"] <= strike_hi * 1.05 and o["oi"] > 0:
                g = oa.bs_gamma(spot, o["strike"], T, iv, r)
                if g:
                    gex_by_strike[o["strike"]] = gex_by_strike.get(o["strike"], 0.0) + oa.gex(g, o["oi"], spot, o["kind"])
            # Flux inhabituel : volume du jour supérieur à l'open interest de la veille (positions nouvelles probables)
            # (on écarte les contrats très dans la monnaie, > 10 % : souvent des opérations techniques, ex. arbitrage de dividende)
            deep_itm = o["itm"] and abs(o["strike"] / spot - 1) > 0.10
            if not deep_itm and o["volume"] >= 100 and prem >= 25_000 and (o["oi"] == 0 or o["volume"] / o["oi"] >= 1.0):
                delta = oa.bs_delta(spot, o["strike"], T, iv, o["kind"], r) if iv else None
                flow.append({
                    "contract": o["contract"], "exp": c["exp"], "days": days, "kind": o["kind"], "strike": o["strike"],
                    "volume": o["volume"], "oi": o["oi"], "vol_oi": (o["volume"] / o["oi"]) if o["oi"] else None,
                    "premium": prem, "mid": m or None, "last": o["last"], "bid": o["bid"], "ask": o["ask"],
                    "iv": o["iv"] if _valid_iv(o) else None, "delta": delta,
                    "moneyness": o["strike"] / spot - 1, "side": oa.trade_side(o["last"], o["bid"], o["ask"]),
                    "last_trade": o["last_trade"],
                })
        tot["call_vol"] += cv; tot["put_vol"] += pv; tot["call_oi"] += coi; tot["put_oi"] += poi
        for k in sorted({o["strike"] for o in calls + puts}):
            if strike_lo <= k <= strike_hi:
                oi_rows.append((c["exp"], k, cmap.get(k, {}).get("oi", 0.0), pmap.get(k, {}).get("oi", 0.0)))
        expiries.append({
            "exp": c["exp"], "days": days, "atm_strike": atm_k, "atm_iv": atm_iv,
            "straddle": straddle, "expected_move": straddle, "expected_move_pct": (straddle / spot) if straddle else None,
            "iv_move_pct": (atm_iv * math.sqrt(T)) if atm_iv else None,
            "max_pain": oa.max_pain([(o["strike"], o["oi"]) for o in calls], [(o["strike"], o["oi"]) for o in puts]),
            "call_volume": cv, "put_volume": pv, "call_oi": coi, "put_oi": poi,
            "pcr_volume": (pv / cv) if cv else None, "pcr_oi": (poi / coi) if coi else None,
            "skew_95_105": (p95 - c105) if p95 is not None and c105 is not None else None,
        })

    # Surface d'intensité (open interest calls / puts) sur une grille de strikes commune, normalisée 0-1
    oi_surface = _oi_surface(oi_rows, [e["exp"] for e in expiries], spot)
    gex_levels = sorted((k, v) for k, v in gex_by_strike.items() if strike_lo <= k <= strike_hi)
    flow.sort(key=lambda f: f["premium"], reverse=True)
    return {
        "symbol": symbol, "name": next((c["name"] for c in chains if c["name"]), symbol), "currency": chains[0]["currency"],
        "spot": spot, "spot_time": datetime.fromtimestamp(int(spot_time), tz=timezone.utc).isoformat() if isinstance(spot_time, (int, float)) else None,
        "generated_at": now.isoformat(), "source": SOURCE, "status": "delayed",
        "risk_free": r, "risk_free_source": r_src,
        "all_expiries": exps_all, "expiries": expiries,
        "moneyness": MONEYNESS, "iv_surface": iv_surface, "smiles": smiles, "oi_surface": oi_surface,
        "gex": [{"strike": k, "gex": v} for k, v in gex_levels],
        "gex_total": sum(v for _, v in gex_levels), "gamma_flip": oa.gamma_flip(gex_levels),
        "totals": tot | {"pcr_volume": (tot["put_vol"] / tot["call_vol"]) if tot["call_vol"] else None,
                         "pcr_oi": (tot["put_oi"] / tot["call_oi"]) if tot["call_oi"] else None},
        "flow": flow[:60],
        "notes": [
            "Données Yahoo Finance différées (~15 min). Volume = cumul de la séance ; open interest = fin de séance précédente.",
            "Flux inhabituel : contrats dont le volume du jour dépasse l'open interest de la veille (≥ 100 contrats et ≥ 25 000 $ de prime), "
            "hors contrats à plus de 10 % dans la monnaie (souvent des opérations techniques). "
            "Le côté (achat/vente) est déduit du dernier prix comparé au bid/ask de l'instantané : c'est une estimation.",
            "Gamma et delta calculés ici par Black-Scholes ; l'exposition gamma des teneurs de marché suppose qu'ils sont acheteurs des calls "
            "et vendeurs des puts du public. Hypothèse usuelle, non vérifiable.",
        ],
    }


def _safe_chain(symbol: str, exp: str) -> dict | None:
    try:
        return chain(symbol, exp)
    except ProviderError as exc:
        log.warning("%s", exc)
        return None


def _oi_surface(rows: list[tuple], exps: list[str], spot: float, buckets: int = 25) -> dict:
    lo, hi = spot * 0.8, spot * 1.2
    step = (hi - lo) / buckets
    grid = [lo + step * (i + 0.5) for i in range(buckets)]
    idx = {e: i for i, e in enumerate(exps)}
    calls = [[0.0] * buckets for _ in exps]
    puts = [[0.0] * buckets for _ in exps]
    for exp, k, coi, poi in rows:
        b = min(int((k - lo) / step), buckets - 1)
        if b < 0 or exp not in idx:
            continue
        calls[idx[exp]][b] += coi
        puts[idx[exp]][b] += poi
    mx = max([max(r) for r in calls + puts] + [1.0])
    return {"strikes": grid, "exps": exps,
            "calls": [[v / mx for v in r] for r in calls], "puts": [[v / mx for v in r] for r in puts],
            "max_oi": mx}


# ---------- Régime de volatilité ----------
VOL_INDEXES = [
    ("^VIX9D", "VIX 9 jours", "Volatilité attendue du S&P 500 sur 9 jours"),
    ("^VIX", "VIX (30 jours)", "« Indice de la peur » : volatilité attendue du S&P 500 sur 30 jours"),
    ("^VIX3M", "VIX 3 mois", "Volatilité attendue du S&P 500 sur 3 mois"),
    ("^VIX6M", "VIX 6 mois", "Volatilité attendue du S&P 500 sur 6 mois"),
    ("^VVIX", "VVIX", "Volatilité du VIX lui-même (nervosité sur la nervosité)"),
    ("^SKEW", "SKEW Cboe", "Prix des protections contre un krach (queue gauche)"),
    ("^MOVE", "MOVE", "Volatilité attendue des taux US (le « VIX des obligations »)"),
    ("^VXN", "VXN", "Volatilité attendue du Nasdaq 100"),
    ("^OVX", "OVX", "Volatilité attendue du pétrole"),
    ("^GVZ", "GVZ", "Volatilité attendue de l'or"),
]


def vol_regime() -> dict:
    def compute():
        quotes = market.yahoo_quotes([(s, n) for s, n, _ in VOL_INDEXES])
        items = []
        for (s, n, d), q in zip(VOL_INDEXES, quotes):
            items.append(q.model_dump(mode="json") | {"desc": d})
        hist, pct = [], None
        try:
            df, _ = yahoo.history("^VIX", "2y", "1d")
            closes = df["Close"].dropna()
            hist = [{"t": pd.Timestamp(i).date().isoformat(), "v": float(v)} for i, v in closes.items()]
            last = float(closes.iloc[-1])
            pct = float((closes < last).mean())
        except ProviderError as exc:
            log.warning("Historique VIX : %s", exc)
        by = {it["symbol"]: it for it in items}
        v30, v3m = (by.get("^VIX") or {}).get("price"), (by.get("^VIX3M") or {}).get("price")
        return {"items": items, "vix_history": hist, "vix_percentile_2y": pct,
                "term_ratio": (v30 / v3m) if v30 and v3m else None,
                "generated_at": datetime.now(timezone.utc).isoformat(), "source": "Yahoo Finance (indices Cboe, ICE BofA MOVE)"}
    return cache.get_or_compute("volregime", 120, compute)
