"""Client de l'API Claude (Anthropic). La clé est lue dans backend/.env et ne quitte jamais le serveur."""
from __future__ import annotations

from functools import lru_cache

import anthropic

from ..config import get_settings
from .base import ProviderError


@lru_cache
def _client(key: str) -> anthropic.Anthropic:
    return anthropic.Anthropic(api_key=key, timeout=180.0, max_retries=2)


def client() -> anthropic.Anthropic:
    key = get_settings().anthropic_api_key
    if not key:
        raise ProviderError("Clé API Claude absente : ajoute ANTHROPIC_API_KEY dans backend\\.env puis relance le terminal.")
    return _client(key)


def model() -> str:
    return get_settings().anthropic_model or "claude-opus-5-5"


def explain(exc: Exception) -> ProviderError:
    """Message lisible pour les erreurs de l'API."""
    if isinstance(exc, anthropic.AuthenticationError):
        return ProviderError("Clé API Claude refusée : vérifie ANTHROPIC_API_KEY dans backend\\.env.")
    if isinstance(exc, anthropic.PermissionDeniedError):
        return ProviderError("Accès refusé par l'API Claude (droits du compte ou du modèle).")
    if isinstance(exc, anthropic.RateLimitError):
        return ProviderError("Limite de requêtes de l'API Claude atteinte : réessaie dans une minute.")
    if isinstance(exc, anthropic.BadRequestError) and "credit" in str(exc).lower():
        return ProviderError("Crédit API Claude insuffisant : recharge le compte sur console.anthropic.com.")
    if isinstance(exc, anthropic.APIConnectionError):
        return ProviderError("API Claude injoignable (connexion Internet ?).")
    if isinstance(exc, anthropic.APIStatusError):
        return ProviderError(f"Erreur de l'API Claude ({exc.status_code}).")
    return ProviderError(f"Erreur de l'API Claude : {exc}")
