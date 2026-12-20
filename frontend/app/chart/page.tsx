import { Suspense } from "react";
import ChartWorkspace from "./ChartWorkspace";

export default function Page() {
  return <Suspense fallback={<div className="empty"><span className="spinner" /></div>}><ChartWorkspace /></Suspense>;
}
