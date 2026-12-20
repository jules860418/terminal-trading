"use client";
import { useEffect, useRef } from "react";
import {
  createChart, createSeriesMarkers, CandlestickSeries, LineSeries, HistogramSeries,
  ColorType, CrosshairMode, LineStyle, PriceScaleMode,
  type IChartApi, type ISeriesApi, type SeriesType, type Time, type LogicalRange, type SeriesMarker,
} from "lightweight-charts";
import type { ChartResponse } from "@/lib/types";
import { alpha, cssVar } from "@/lib/theme";

export type Toggles = Record<string, boolean>;

// Couleurs relues dans le thème actif (variables CSS de globals.css).
function themeColors() {
  const v = cssVar;
  const up = v("--up"), down = v("--down"), accent = v("--accent"), blue = v("--accent-2");
  return {
    up, down, grid: v("--chart-grid"), text: v("--text-2"), line: v("--line-2"), bg: v("--panel"), hover: v("--text-3"),
    sma20: accent, sma50: blue, sma100: v("--c-violet"), sma200: v("--c-contrast"),
    ema20: v("--c-teal"), ema50: v("--c-pink"), bb: v("--c-bb"), vwap: v("--c-yellow"), fib: v("--c-fib"),
    sup: up, res: down, trend: accent, violet: v("--c-violet"), contrast: v("--c-contrast"), mono: v("--mono"),
    cmp: [blue, accent, v("--c-violet"), v("--c-teal"), v("--c-pink")],
  };
}

const t = (x: number) => x as Time;

export default function PriceChart({ data, compare, toggles, chartType }: {
  data: ChartResponse; compare: ChartResponse[]; toggles: Toggles; chartType: "candles" | "line";
}) {
  const el = useRef<HTMLDivElement>(null);
  const savedRange = useRef<{ key: string; range: LogicalRange | null }>({ key: "", range: null });

  useEffect(() => {
    if (!el.current) return;
    const key = `${data.symbol}|${data.range}|${data.interval}`;
    const comparing = compare.length > 0;
    const C = themeColors();
    const CMP = C.cmp;
    const chart: IChartApi = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: C.bg }, textColor: C.text, fontFamily: C.mono, fontSize: 11,
                panes: { separatorColor: C.line, separatorHoverColor: C.hover, enableResize: true } },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: C.line, mode: comparing ? PriceScaleMode.Percentage : PriceScaleMode.Normal },
      timeScale: { borderColor: C.line, timeVisible: data.intraday, secondsVisible: false, rightOffset: 4 },
      localization: { locale: "fr-FR" },
    });

    const bars = data.bars;
    let main: ISeriesApi<SeriesType>;
    if (chartType === "candles" && !comparing) {
      main = chart.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down });
      main.setData(bars.map((b) => ({ time: t(b.time), open: b.open, high: b.high, low: b.low, close: b.close })));
    } else {
      main = chart.addSeries(LineSeries, { color: comparing ? C.contrast : C.sma50, lineWidth: 2, title: comparing ? data.symbol : undefined });
      main.setData(bars.map((b) => ({ time: t(b.time), value: b.close })));
    }

    compare.forEach((cd, i) => {
      const s = chart.addSeries(LineSeries, { color: CMP[i % CMP.length], lineWidth: 2, title: cd.symbol });
      s.setData(cd.bars.map((b) => ({ time: t(b.time), value: b.close })));
    });

    // Volume (superposé en bas du panneau principal)
    if (toggles.volume && bars.some((b) => b.volume)) {
      const vol = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      const unusual = new Set((toggles.unusual && data.unusual_volume ? data.unusual_volume : []).map((u) => u.time));
      vol.setData(bars.map((b) => ({
        time: t(b.time), value: b.volume ?? 0,
        color: unusual.has(b.time) ? alpha(C.trend, 0.9) : b.close >= b.open ? alpha(C.up, 0.35) : alpha(C.down, 0.35),
      })));
    }

    const lines = data.lines || {};
    const addLine = (k: string, color: string, width = 1, style = LineStyle.Solid, title?: string) => {
      if (!lines[k]?.length) return;
      const s = chart.addSeries(LineSeries, { color, lineWidth: width as 1, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title });
      s.setData(lines[k].map((p) => ({ time: t(p.time), value: p.value })));
    };
    if (!comparing) {
      (["sma20", "sma50", "sma100", "sma200", "ema20", "ema50"] as const).forEach((k) => toggles[k] && addLine(k, C[k], 1));
      if (toggles.bollinger) { addLine("bb_upper", C.bb); addLine("bb_mid", C.bb, 1, LineStyle.Dashed); addLine("bb_lower", C.bb); }
      if (toggles.vwap) addLine("vwap", C.vwap, 1, LineStyle.Solid);

      if (toggles.fibonacci && data.fibonacci) {
        data.fibonacci.levels.forEach((l) => main.createPriceLine({ price: l.price, color: C.fib, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: `Fib ${(l.ratio * 100).toFixed(1)}%` }));
      }
      if (toggles.levels && data.levels) {
        data.levels.forEach((l) => main.createPriceLine({ price: l.price, color: l.kind === "support" ? C.sup : C.res, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: `${l.kind === "support" ? "S" : "R"} ×${l.touches}` }));
      }
      if (toggles.trend && data.trend) {
        const tr = data.trend;
        const n = tr.lookback;
        const times = bars.slice(-n).map((b) => b.time);
        const s = chart.addSeries(LineSeries, { color: C.trend, lineWidth: 2, lineStyle: LineStyle.LargeDashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        s.setData(times.map((tm, i) => ({ time: t(tm), value: tr.start_value * Math.pow(tr.end_value / tr.start_value, n > 1 ? i / (n - 1) : 0) })));
      }
      const markers: SeriesMarker<Time>[] = [];
      if (toggles.crosses && data.crosses) {
        data.crosses.forEach((c) => markers.push({ time: t(c.time), position: c.kind === "golden" ? "belowBar" : "aboveBar", color: c.kind === "golden" ? C.up : C.down, shape: c.kind === "golden" ? "arrowUp" : "arrowDown", text: c.kind === "golden" ? "Golden cross" : "Death cross" }));
      }
      if (toggles.unusual && data.unusual_volume) {
        data.unusual_volume.forEach((u) => markers.push({ time: t(u.time), position: "aboveBar", color: C.trend, shape: "circle", size: 0.6, text: `Vol ×${u.ratio.toFixed(1)}` }));
      }
      if (markers.length) createSeriesMarkers(main, markers.sort((a, b) => (a.time as number) - (b.time as number)));
    }

    // Panneaux inférieurs
    let pane = 1;
    const heights: number[] = [];
    if (toggles.rsi && data.rsi?.length && !comparing) {
      const s = chart.addSeries(LineSeries, { color: C.violet, lineWidth: 1, priceLineVisible: false, title: "RSI 14" }, pane);
      s.setData(data.rsi.map((p) => ({ time: t(p.time), value: p.value })));
      s.createPriceLine({ price: 70, color: C.res, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: "" });
      s.createPriceLine({ price: 30, color: C.sup, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: "" });
      heights.push(110);
      pane++;
    }
    if (toggles.macd && data.macd && !comparing) {
      const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, title: "MACD 12/26/9" }, pane);
      h.setData(data.macd.hist.map((p) => ({ time: t(p.time), value: p.value, color: p.value >= 0 ? alpha(C.up, 0.6) : alpha(C.down, 0.6) })));
      const m = chart.addSeries(LineSeries, { color: C.sma50, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }, pane);
      m.setData(data.macd.macd.map((p) => ({ time: t(p.time), value: p.value })));
      const sg = chart.addSeries(LineSeries, { color: C.sma20, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }, pane);
      sg.setData(data.macd.signal.map((p) => ({ time: t(p.time), value: p.value })));
      heights.push(120);
      pane++;
    }
    if (toggles.atr && data.atr?.length && !comparing) {
      const s = chart.addSeries(LineSeries, { color: C.ema20, lineWidth: 1, priceLineVisible: false, title: "ATR 14" }, pane);
      s.setData(data.atr.map((p) => ({ time: t(p.time), value: p.value })));
      heights.push(90);
      pane++;
    }

    // Proportions des panneaux (robuste au redimensionnement automatique)
    const panes = chart.panes();
    if (panes.length > 1) {
      const sub = heights.reduce((a, b) => a + b, 0);
      panes[0].setStretchFactor(Math.max(1, (el.current.clientHeight || 700) - sub));
      heights.forEach((h, i) => panes[i + 1]?.setStretchFactor(h));
    }

    if (savedRange.current.key === key && savedRange.current.range) chart.timeScale().setVisibleLogicalRange(savedRange.current.range);
    else chart.timeScale().fitContent();
    const onRange = (r: LogicalRange | null) => { savedRange.current = { key, range: r }; };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);

    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      chart.remove();
    };
  }, [data, compare, toggles, chartType]);

  return <div ref={el} style={{ width: "100%", height: "100%" }} />;
}
