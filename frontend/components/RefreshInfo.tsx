"use client";
export default function RefreshInfo({ updatedAt, loading, stale, error, onReload }: {
  updatedAt: Date | null; loading: boolean; stale: boolean; error: string | null; onReload: () => void;
}) {
  return (
    <span className="right">
      {loading && <span className="spinner" />}
      {stale && <span className="badge stale" title={error || ""}>OBSOLÈTE</span>}
      <span>MAJ {updatedAt ? updatedAt.toLocaleTimeString("fr-FR") : "—"}</span>
      <button className="btn" onClick={onReload}>Actualiser</button>
    </span>
  );
}
