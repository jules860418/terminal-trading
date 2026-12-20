export default function ComingSoon({ title, phase, items }: { title: string; phase: number; items: string[] }) {
  return (
    <div>
      <div className="page-head"><h1>{title}</h1><span className="sub">Module prévu en phase {phase}, pas encore développé</span></div>
      <section className="panel"><div className="panel-body">
        <p className="muted">Ce module n&apos;affiche volontairement aucune donnée tant qu&apos;il n&apos;est pas branché sur de vraies sources. Contenu prévu :</p>
        <ul className="muted">{items.map((i) => <li key={i}>{i}</li>)}</ul>
      </div></section>
    </div>
  );
}
