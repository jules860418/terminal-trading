"use client";
import { useEffect, useState } from "react";

/** Encadré « Comment lire ce graphique », placé sous chaque graphique. Ouvert par défaut ; l'état est mémorisé par encadré. */
export default function Explain({ id, title = "Comment lire ce graphique", children }: { id: string; title?: string; children: React.ReactNode }) {
  const key = `tt.explain.${id}`;
  const [open, setOpen] = useState(true);
  useEffect(() => {
    try { if (localStorage.getItem(key) === "0") setOpen(false); } catch {}
  }, [key]);
  return (
    <details className="explain" open={open} onToggle={(e) => {
      const o = (e.target as HTMLDetailsElement).open;
      setOpen(o);
      try { localStorage.setItem(key, o ? "1" : "0"); } catch {}
    }}>
      <summary>{title}</summary>
      <div className="explain-body">{children}</div>
    </details>
  );
}
