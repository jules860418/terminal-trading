# Terminal Trading

Terminal d'analyse des marchés financiers, local et personnel : serveur Python (FastAPI) + interface Next.js en dark mode.

Plan et architecture : voir le document « Terminal financier — Architecture et plan de développement ».

## Démarrage (Windows)

Prérequis : [Python 3.11+](https://www.python.org/downloads/) (cocher « Add to PATH ») et [Node.js LTS](https://nodejs.org).

1. Double-clique sur `start.bat`. La première fois, il installe les dépendances (quelques minutes).
2. Le navigateur s'ouvre sur http://localhost:3000.
3. Optionnel : ouvre `backend\.env` et colle tes clés (FRED, Twelve Data…), puis relance.

Sans aucune clé, l'application fonctionne déjà avec Yahoo Finance et l'export CSV public de FRED.

## Modules

| Module | État | Sources |
| --- | --- | --- |
| Market Overview | ✅ | Yahoo Finance (différé possible), FRED (taux) |
| Watchlists | ✅ | SQLite local |
| Advanced Charting | ✅ | Yahoo Finance ; indicateurs calculés localement |
| Portefeuilles | ✅ | Yahoo Finance (cours ajustés), FRED (taux sans risque) |
| Fondamentaux | ✅ | SEC EDGAR (actions US), Yahoo (cours, forward P/E) |
| Macroéconomie | ✅ | FRED (inflation, PIB, emploi, Fed, BCE, courbe des taux) ; Yahoo pour les relations marché. PMI : enquêtes régionales de la Fed en remplacement (PMI propriétaires) |
| News | ✅ | Flux RSS publics (CNBC, MarketWatch, Fed, BCE, SEC, CoinDesk, Google Actualités, Yahoo par ticker) ; analyse IA via l'API Claude (clé requise) |
| Assistant IA | ✅ | API Claude (outils internes du terminal : cotations, technique, SEC, FRED, news, portefeuilles) ; contrôle automatique des chiffres |

## Principes

- **Aucune donnée simulée.** Une donnée indisponible est affichée comme telle.
- **Fraîcheur visible.** Chaque cotation porte sa source, son horodatage et un badge : `TEMPS RÉEL`, `DIFFÉRÉ`, `QUOTIDIEN`, `INDISPONIBLE`. Yahoo Finance est toujours marqué `DIFFÉRÉ` car il ne garantit pas le temps réel.
- **Clés protégées.** Les clés vivent dans `backend/.env` (ignoré par git). Le navigateur n'appelle que `/api/*`, relayé par Next.js vers le serveur local.
- **Calculs testés.** `cd backend && .venv\Scripts\python -m pytest` (indicateurs vérifiés contre des valeurs de référence calculées à la main).

## Conventions de calcul

- Performances : rendement de prix hors dividendes. 1S / 1M / 1A : comparaison avec la dernière clôture disponible à la même date calendaire. YTD : dernière clôture de l'année précédente. Taux : variation en points de base.
- SMA, EMA (graine = SMA), RSI et ATR de Wilder, MACD 12/26/9, Bollinger 20/2 (écart-type de population), VWAP de séance en intraday, VWAP ancré au début de la période en données quotidiennes.
- Supports/résistances : pivots ±5 barres regroupés (tolérance 0,5 × ATR14 médian), au moins 2 contacts.
- Tendance : régression linéaire du log-prix sur 50 barres (R² < 0,3 = sans tendance nette).
- Volume inhabituel : ≥ 2 × la moyenne des 20 barres précédentes.

## Structure

```
backend/   FastAPI : providers/ (Yahoo, FRED), analytics/ (calculs purs), services/, routers/, tests/
frontend/  Next.js : app/ (pages par module), components/, lib/
```

Yahoo Finance n'a pas d'API officielle : usage personnel uniquement, pas de redistribution des données.
