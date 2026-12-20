"""Adaptateur FRED (Federal Reserve Bank of St. Louis).

Avec clé : API officielle (120 requêtes/min). Sans clé : export CSV public de fred.stlouisfed.org.
Les séries sont des publications officielles (statut « fin de journée » ou date de publication).
"""
from __future__ import annotations

import io
from datetime import date

import httpx
import pandas as pd

from ..config import get_settings
from .base import ProviderError

SOURCE = "FRED (St. Louis Fed)"
API = "https://api.stlouisfed.org/fred"
CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv"
HEADERS = {"User-Agent": "terminal-trading/0.1 (usage personnel)"}


def series(series_id: str, start: date | None = None) -> pd.Series:
    key = get_settings().fred_api_key
    try:
        with httpx.Client(timeout=20, headers=HEADERS) as client:
            if key:
                params = {"series_id": series_id, "api_key": key, "file_type": "json"}
                if start:
                    params["observation_start"] = start.isoformat()
                r = client.get(f"{API}/series/observations", params=params)
                r.raise_for_status()
                obs = r.json().get("observations", [])
                s = pd.Series(
                    {pd.Timestamp(o["date"]): (float(o["value"]) if o["value"] not in (".", "") else None) for o in obs},
                    dtype="float64",
                )
            else:
                params = {"id": series_id}
                if start:
                    params["cosd"] = start.isoformat()
                r = client.get(CSV, params=params)
                r.raise_for_status()
                df = pd.read_csv(io.StringIO(r.text), na_values=["."])
                date_col = df.columns[0]
                s = pd.Series(df[series_id].astype("float64").values, index=pd.to_datetime(df[date_col]))
    except httpx.HTTPError as exc:
        raise ProviderError(f"FRED indisponible pour {series_id} : {exc}") from exc
    except (KeyError, ValueError) as exc:
        raise ProviderError(f"Réponse FRED inattendue pour {series_id} : {exc}") from exc
    s = s.dropna().sort_index()
    if s.empty:
        raise ProviderError(f"Série FRED {series_id} vide.")
    return s
