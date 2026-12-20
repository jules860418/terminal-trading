import { Suspense } from "react";
import Fundamentals from "./Fundamentals";

export default function Page() {
  return <Suspense fallback={<div className="empty"><span className="spinner" /></div>}><Fundamentals /></Suspense>;
}
