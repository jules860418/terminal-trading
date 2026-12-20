import { Suspense } from "react";
import Options from "./Options";

export default function Page() {
  return <Suspense fallback={<div className="empty"><span className="spinner" /></div>}><Options /></Suspense>;
}
