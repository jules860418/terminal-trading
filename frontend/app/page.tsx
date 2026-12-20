"use client";
import { usePolling } from "@/lib/usePolling";
import type { OverviewResponse, SectorsResponse } from "@/lib/types";
import QuoteTable from "@/components/QuoteTable";
import SectorHeatmap from "@/components/SectorHeatmap";
import RefreshInfo from "@/components/RefreshInfo";
import Explain from "@/components/Explain";
import Link from "next/link";

export default function MarketOverview() {
  const ov = usePolling<OverviewResponse>("/api/market/overview", 60_000);
  const sec = usePolling<SectorsResponse>("/api/market/sectors", 120_000);

  return (
    <div>
      <div className="page-head">
        <h1>Market overview</h1>
        <span className="sub">Actualisation automatique toutes les 60 s</span>
        <RefreshInfo updatedAt={ov.updatedAt} loading={ov.loading} stale={ov.stale} error={ov.error} onReload={() => { ov.reload(); sec.reload(); }} />
      </div>

      {ov.error && !ov.data && <div className="notice err" style={{ marginBottom: 12 }}>{ov.error}</div>}
      {!ov.data && !ov.error && <div className="empty"><span className="spinner" /> Chargement des marchés…</div>}

      {ov.data && (
        <div className="grid grid-2">
          {ov.data.groups.map((g) => (
            <section key={g.name} className="panel scroll-x">
              <div className="panel-head">{g.name}</div>
              <QuoteTable items={g.items} />
            </section>
          ))}
        </div>
      )}

      <section className="panel" style={{ marginTop: 12 }}>
        <div className="panel-head">Heatmap sectorielle · S&amp;P 500</div>
        <div className="panel-body">
          {sec.error && !sec.data && <div className="notice err">{sec.error}</div>}
          {!sec.data && !sec.error && <div className="empty"><span className="spinner" /></div>}
          {sec.data && <SectorHeatmap items={sec.data.items} />}
        </div>
        {sec.data && <div className="foot-note">{sec.data.note}</div>}
        <Explain id="home-heatmap">
          <p>Chaque case est un secteur de l&apos;économie américaine (via son ETF). <b>Vert</b> = il monte aujourd&apos;hui, <b>rouge</b> = il baisse ; plus la couleur est vive, plus le mouvement est fort.</p>
          <p>Lecture de pro : si la <b>technologie</b> et la <b>consommation discrétionnaire</b> mènent, le marché prend du risque (« risk-on »). Si ce sont les <b>services aux collectivités</b>, la <b>santé</b> et la <b>consommation de base</b> (secteurs défensifs), les investisseurs se protègent (« risk-off »). Les <b>financières</b> montent souvent quand les taux longs montent.</p>
        </Explain>
      </section>
      <div className="cols cols-3" style={{ marginTop: 6 }}>
        <Link href="/options" className="panel" style={{ padding: 10 }}><b style={{ color: "var(--accent)" }}>OMON · Options &amp; volatilité →</b><div className="dim" style={{ fontSize: 11.5, marginTop: 4 }}>Surfaces 3D, flux inhabituel, put/call, gamma, VIX.</div></Link>
        <Link href="/calendar" className="panel" style={{ padding: 10 }}><b style={{ color: "var(--accent)" }}>ECO · Calendrier économique →</b><div className="dim" style={{ fontSize: 11.5, marginTop: 4 }}>Annonces à venir, consensus, réactions typiques.</div></Link>
        <Link href="/consensus" className="panel" style={{ padding: 10 }}><b style={{ color: "var(--accent)" }}>ANR · Consensus des analystes →</b><div className="dim" style={{ fontSize: 11.5, marginTop: 4 }}>Recommandations, objectifs, prévu vs réalisé.</div></Link>
      </div>

      <p className="foot-note" style={{ border: "none", paddingLeft: 0 }}>
        Performances : rendements de prix hors dividendes. 1S, 1M et 1A comparent au dernier cours de clôture disponible à la même date calendaire ;
        YTD compare à la dernière clôture de l&apos;année précédente. Taux en points de base (pb). Le badge DIFFÉRÉ signifie que le fournisseur
        ne garantit pas le temps réel. Heures en heure de Paris ; « Clôt. » signifie que la place est fermée et que le prix affiché est la clôture de la séance indiquée (survole l&apos;horodatage pour l&apos;heure exacte de la dernière cotation).
      </p>
    </div>
  );
}
