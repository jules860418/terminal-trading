import { Suspense } from "react";
import Consensus from "./Consensus";

export default function Page() {
  return <Suspense fallback={<div className="empty"><span className="spinner" /></div>}><Consensus /></Suspense>;
}
