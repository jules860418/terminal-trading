import type { DataStatus } from "@/lib/types";

const LABEL: Record<DataStatus, string> = {
  realtime: "TEMPS RÉEL",
  delayed: "DIFFÉRÉ",
  eod: "QUOTIDIEN",
  unavailable: "INDISPONIBLE",
};

export default function StatusBadge({ status, note }: { status: DataStatus; note?: string | null }) {
  return <span className={`badge ${status}`} title={note || undefined}>{LABEL[status]}</span>;
}
