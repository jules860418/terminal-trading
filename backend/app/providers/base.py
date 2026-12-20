"""Modèles communs : chaque donnée porte sa source, son horodatage et son statut de fraîcheur."""
from __future__ import annotations

from datetime import datetime
from enum import Enum

from pydantic import BaseModel


class DataStatus(str, Enum):
    realtime = "realtime"      # temps réel garanti par le fournisseur et l'abonnement
    delayed = "delayed"        # différé (ou possiblement différé)
    eod = "eod"                # fin de journée / publication quotidienne
    unavailable = "unavailable"


class ProviderError(Exception):
    """Erreur d'un fournisseur ; le message est affichable à l'utilisateur."""


class Bar(BaseModel):
    time: int  # secondes UNIX (UTC) ; pour le quotidien, minuit UTC de la date de séance
    open: float
    high: float
    low: float
    close: float
    volume: float | None = None


class Quote(BaseModel):
    symbol: str
    name: str | None = None
    price: float | None = None
    currency: str | None = None
    change: float | None = None
    change_pct: float | None = None
    perf: dict[str, float | None] = {}
    perf_unit: str = "pct"   # "pct" ou "bp"
    as_of: datetime | None = None
    session_date: str | None = None     # date de la séance de la dernière cotation (heure de la place)
    market_closed: bool | None = None   # True si aucune cotation depuis plus de 30 min : le prix est la dernière clôture
    exchange_tz: str | None = None      # fuseau horaire de la place (ex. America/New_York)
    exchange: str | None = None
    source: str
    status: DataStatus
    status_note: str | None = None
    error: str | None = None
    spark: list[float] = []
