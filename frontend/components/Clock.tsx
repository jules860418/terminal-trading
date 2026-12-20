"use client";
import { useEffect, useState } from "react";

const ZONES = [
  { label: "PAR", tz: "Europe/Paris" },
  { label: "NY", tz: "America/New_York" },
  { label: "LDN", tz: "Europe/London" },
  { label: "TKY", tz: "Asia/Tokyo" },
];

export default function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000 * 15);
    return () => clearInterval(t);
  }, []);
  if (!now) return <div className="clock" />;
  return (
    <div className="clock">
      {ZONES.map((z) => (
        <span key={z.tz}>
          {z.label} <b>{now.toLocaleTimeString("fr-FR", { timeZone: z.tz, hour: "2-digit", minute: "2-digit" })}</b>
        </span>
      ))}
    </div>
  );
}
