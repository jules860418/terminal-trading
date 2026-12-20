"""Market Overview : indices, actifs, taux, heatmap sectorielle."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone

from ..analytics.performance import period_changes
from ..cache import cache
from ..config import get_settings
from ..providers import fred, yahoo
from ..providers.base import DataStatus, ProviderError, Quote

# (groupe, symbole Yahoo, libellé)
INSTRUMENTS: list[tuple[str, str, str]] = [
    ("Indices US", "^GSPC", "S&P 500"),
    ("Indices US", "^IXIC", "Nasdaq Composite"),
    ("Indices US", "^NDX", "Nasdaq 100"),
    ("Indices US", "^DJI", "Dow Jones"),
    ("Indices US", "^RUT", "Russell 2000"),
    ("Indices internationaux", "^FCHI", "CAC 40"),
    ("Indices internationaux", "^GDAXI", "DAX"),
    ("Indices internationaux", "^FTSE", "FTSE 100"),
    ("Indices internationaux", "^N225", "Nikkei 225"),
    ("Volatilité", "^VIX", "VIX"),
    ("Matières premières", "GC=F", "Or (future COMEX)"),
    ("Matières premières", "SI=F", "Argent (future COMEX)"),
    ("Matières premières", "CL=F", "Pétrole WTI (future NYMEX)"),
    ("Matières premières", "BZ=F", "Pétrole Brent (future ICE)"),
    ("Devises", "EURUSD=X", "EUR/USD"),
    ("Devises", "JPY=X", "USD/JPY"),
    ("Crypto", "BTC-USD", "Bitcoin"),
    ("Crypto", "ETH-USD", "Ethereum"),
    ("Crypto", "SOL-USD", "Solana"),
    ("Crypto", "XRP-USD", "XRP"),
    ("Crypto", "BNB-USD", "BNB"),
    ("Crypto", "ADA-USD", "Cardano"),
    ("Crypto", "DOGE-USD", "Dogecoin"),
]

# Taux souverains US : séries FRED officielles (rendement à maturité constante, quotidien)
RATES: list[tuple[str, str]] = [
    ("DGS2", "US Treasury 2 ans"),
    ("DGS10", "US Treasury 10 ans"),
    ("DGS30", "US Treasury 30 ans"),
]

SECTORS: list[tuple[str, str]] = [
    ("XLK", "Technologie"),
    ("XLC", "Services de communication"),
    ("XLY", "Consommation discrétionnaire"),
    ("XLF", "Finance"),
    ("XLV", "Santé"),
    ("XLI", "Industrie"),
    ("XLP", "Consommation de base"),
    ("XLE", "Énergie"),
    ("XLB", "Matériaux"),
    ("XLU", "Services aux collectivités"),
    ("XLRE", "Immobilier"),
]


def _ttl() -> int:
    return get_settings().quote_cache_seconds


def yahoo_quote(symbol: str, name: str | None = None) -> Quote:
    q = cache.get_or_compute(f"yq:{symbol}", _ttl(), lambda: yahoo.quote(symbol, name))
    if name and q.name != name:
        q = q.model_copy(update={"name": name})
    return q


def yahoo_quotes(items: list[tuple[str, str | None]]) -> list[Quote]:
    with ThreadPoolExecutor(max_workers=6) as pool:
        return list(pool.map(lambda it: yahoo_quote(it[0], it[1]), items))


def rate_quote(series_id: str, name: str) -> Quote:
    def compute() -> Quote:
        try:
            s = fred.series(series_id, start=date(date.today().year - 2, 1, 1))
        except ProviderError as exc:
            return Quote(symbol=series_id, name=name, source=fred.SOURCE, status=DataStatus.unavailable, error=str(exc))
        perf = period_changes(s, "bp")
        last_date = s.index[-1]
        return Quote(
            symbol=series_id, name=name, price=float(s.iloc[-1]), currency="%",
            change=perf.get("1D"), change_pct=None, perf=perf, perf_unit="bp",
            as_of=datetime(last_date.year, last_date.month, last_date.day, tzinfo=timezone.utc),
            exchange="US Treasury", source=fred.SOURCE, status=DataStatus.eod,
            status_note="Rendement quotidien publié par le Trésor US via FRED (valeur de la date indiquée, publiée le jour ouvré suivant).",
            spark=[float(x) for x in s.iloc[-66:].tolist()],
        )
    # Données quotidiennes : cache 30 min
    return cache.get_or_compute(f"fred:{series_id}", 1800, compute)


def overview() -> dict:
    quotes = yahoo_quotes([(s, n) for _, s, n in INSTRUMENTS])
    groups: dict[str, list[dict]] = {}
    for (group, _, _), q in zip(INSTRUMENTS, quotes):
        groups.setdefault(group, []).append(q.model_dump(mode="json"))
    with ThreadPoolExecutor(max_workers=3) as pool:
        rates = list(pool.map(lambda r: rate_quote(*r), RATES))
    groups["Taux US"] = [r.model_dump(mode="json") for r in rates]
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "groups": [{"name": k, "items": v} for k, v in groups.items()],
    }


def sectors() -> dict:
    quotes = yahoo_quotes(list(SECTORS))
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "note": "Secteurs du S&P 500 représentés par les ETF Select Sector SPDR (rendements de prix, hors dividendes).",
        "items": [q.model_dump(mode="json") for q in quotes],
    }
