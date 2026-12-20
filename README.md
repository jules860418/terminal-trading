# Terminal Trading

Terminal d'analyse des marchés financiers, local et personnel : serveur Python (FastAPI) + interface Next.js en dark mode.

Plan et architecture : voir le document « Terminal financier — Architecture et plan de développement ».

## Démarrage (Windows)

Prérequis : [Python 3.11+](https://www.python.org/downloads/) (cocher « Add to PATH ») et [Node.js LTS](https://nodejs.org).

1. Double-clique sur `start.bat`. La première fois, il installe les dépendances (quelques minutes).
2. Le navigateur s'ouvre sur http://localhost:3000.
3. Optionnel : ouvre `backend\.env` et colle tes clés (FRED, Twelve Data…), puis relance.

Sans aucune clé, l'application fonctionne déjà avec Yahoo Finance et l'export CSV public de FRED.

## Application de bureau (Windows)

Raccourci « Terminal Trading » sur le Bureau et dans le menu Démarrer : il ouvre une fenêtre dédiée, démarre le serveur Python et l'interface, et les arrête à la fermeture (`desktop/`, Electron). Après une modification de l'interface, le premier lancement recompile (1 à 3 min). Journal : `desktop/launcher.log`. F5 recharge, F11 plein écran, F12 outils.

Installation sur un autre PC : lancer `start.bat` une fois, puis `cd desktop`, `npm install`, et `powershell -ExecutionPolicy Bypass -File desktop\install-shortcut.ps1`.

## Sur iPhone

Lancer le raccourci « Terminal Trading (accès iPhone) » : la barre de titre affiche l'adresse (ex. `http://192.168.1.29:3000`). Sur l'iPhone, connecté au même Wi-Fi, ouvrir cette adresse dans Safari, puis Partager → « Sur l'écran d'accueil ». Le PC doit rester allumé avec l'appli ouverte. Hors de chez soi : installer Tailscale sur le PC et l'iPhone, puis utiliser l'adresse Tailscale du PC.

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
| Options & volatilité (OMON) | ✅ | Yahoo Finance (chaînes d'options différées ~15 min) ; surfaces 3D de volatilité implicite et d'open interest, flux inhabituel (volume > OI), put/call, max pain, gamma des teneurs de marché (Black-Scholes, estimation), VIX/VVIX/SKEW/MOVE/OVX/GVZ |
| Calendrier économique (ECO) | ✅ | Yahoo Finance (dates, précédent, réalisé, 4 semaines) + ForexFactory (consensus et importance, semaine en cours) + calendrier FOMC 2027 de la Fed ; réactions typiques par type d'annonce ; mouvement implicite des options SPY ; calendrier des résultats (BPA attendu vs publié) |
| Consensus analystes (ANR) | ✅ | Yahoo Finance : recommandations, objectifs de cours, estimations et révisions de BPA, surprises, avis des banques (relèvements/abaissements) ; aussi dans News |

## Thème et commandes

Thème « Bloomberg » par défaut (noir/orange, bandeau défilant des cours) ; les autres thèmes restent dans le sélecteur. La barre de recherche accepte des commandes : `NVDA OMON` (options), `ECO` (calendrier), `ANR AAPL` (consensus), `CN TSLA` (news), `GP SPY` (graphique), `DES MSFT` (fondamentaux). Chaque graphique a un encadré « Comment lire ce graphique » (repliable, mémorisé).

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
