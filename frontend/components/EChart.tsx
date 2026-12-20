"use client";
import { useEffect, useRef, useState } from "react";
import * as echarts from "echarts";
import { cssVar } from "@/lib/theme";

// Couleurs des graphiques, relues dans le thème actif (variables CSS) à chaque utilisation.
export const ECH = {
  get text() { return cssVar("--text-2"); }, get line() { return cssVar("--line-2"); }, get grid() { return cssVar("--chart-grid"); },
  bg: "transparent", get panel() { return cssVar("--panel"); }, get panel2() { return cssVar("--panel-2"); }, get textMain() { return cssVar("--text"); },
  get up() { return cssVar("--up"); }, get down() { return cssVar("--down"); }, get accent() { return cssVar("--accent"); },
  get blue() { return cssVar("--accent-2"); }, get violet() { return cssVar("--c-violet"); }, get teal() { return cssVar("--c-teal"); },
  get white() { return cssVar("--c-contrast"); }, get pink() { return cssVar("--c-pink"); }, get yellow() { return cssVar("--c-yellow"); },
  get mono() { return cssVar("--mono"); }, get sans() { return cssVar("--sans"); },
};

export const baseAxis = {
  get axisLine() { return { lineStyle: { color: ECH.line } }; },
  get axisLabel() { return { color: ECH.text, fontFamily: ECH.mono, fontSize: 10.5 }; },
  get splitLine() { return { lineStyle: { color: ECH.grid } }; },
};

// Extension 3D (echarts-gl) chargée à la demande, uniquement dans le navigateur.
let glReady: Promise<unknown> | null = null;
const loadGl = () => (glReady ??= import("echarts-gl"));

export default function EChart({ option, height = 320, gl = false }: { option: echarts.EChartsCoreOption; height?: number; gl?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const inst = useRef<echarts.ECharts | null>(null);
  const [ready, setReady] = useState(!gl);
  const [glErr, setGlErr] = useState<string | null>(null);
  useEffect(() => {
    if (!gl) return;
    loadGl().then(() => setReady(true)).catch((e) => setGlErr(String(e)));
  }, [gl]);
  useEffect(() => {
    if (!ref.current || !ready) return;
    inst.current = echarts.init(ref.current, undefined, { renderer: "canvas" });
    const ro = new ResizeObserver(() => inst.current?.resize());
    ro.observe(ref.current);
    return () => { ro.disconnect(); inst.current?.dispose(); inst.current = null; };
  }, [ready]);
  useEffect(() => {
    if (!ready) return;
    inst.current?.setOption({ backgroundColor: ECH.bg, textStyle: { fontFamily: ECH.sans }, ...option }, true);
  }, [option, ready]);
  if (glErr) return <div className="notice err">Affichage 3D indisponible sur cet appareil (WebGL) : {glErr}</div>;
  return <div ref={ref} style={{ width: "100%", height }} />;
}
