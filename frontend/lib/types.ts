export type DataStatus = "realtime" | "delayed" | "eod" | "unavailable";

export interface Quote {
  symbol: string;
  name: string | null;
  price: number | null;
  currency: string | null;
  change: number | null;
  change_pct: number | null;
  perf: Record<string, number | null>;
  perf_unit: "pct" | "bp";
  as_of: string | null;
  session_date?: string | null;
  market_closed?: boolean | null;
  exchange_tz?: string | null;
  exchange: string | null;
  source: string;
  status: DataStatus;
  status_note: string | null;
  error: string | null;
  spark: number[];
}

export interface OverviewResponse {
  generated_at: string;
  groups: { name: string; items: Quote[] }[];
}

export interface SectorsResponse {
  generated_at: string;
  note: string;
  items: Quote[];
}

export interface Watchlist {
  id: number;
  name: string;
  symbols: string[];
}

export interface SearchResult {
  symbol: string;
  name: string;
  exchange: string | null;
  type: string | null;
}

export interface Bar { time: number; open: number; high: number; low: number; close: number; volume: number | null }
export interface Pt { time: number; value: number }
export interface Level { price: number; touches: number; kind: "support" | "résistance"; last_touch: number }
export interface ChartResponse {
  symbol: string; name: string; currency: string | null; exchange: string | null; timezone: string | null;
  range: string; interval: string; intervals: string[]; intraday: boolean;
  source: string; status: DataStatus; status_note: string; last_time: number | null;
  bars: Bar[];
  lines?: Record<string, Pt[]>;
  macd?: { macd: Pt[]; signal: Pt[]; hist: Pt[] };
  rsi?: Pt[]; atr?: Pt[];
  fibonacci?: { direction: string; high: number; low: number; levels: { ratio: number; price: number }[] };
  levels?: Level[];
  trend?: { label: string; slope_annualized_pct: number | null; r2: number; lookback: number; start_value: number; end_value: number; start_time: number; end_time: number; change_over_lookback_pct: number } | null;
  unusual_volume?: { time: number; ratio: number }[];
  crosses?: { time: number; kind: "golden" | "death" }[];
  notes?: Record<string, string>;
}

export interface Holding { symbol: string; weight: number }
export interface Portfolio { id: number; name: string; holdings: Holding[] }
export interface Metrics {
  total_return: number; cagr: number; annualized_return: number; annualized_volatility: number; max_drawdown: number;
  sharpe: number | null; sortino: number | null; days: number; best_day: number; worst_day: number;
  beta?: number | null; alpha?: number | null; correlation_benchmark?: number;
}
export interface AnalyzeResponse {
  start: string; end: string; days: number; base_currency: string; rebalance: string; risk_free: number; benchmark: string | null;
  portfolio: Metrics; equal_weight: Metrics; benchmark_metrics: Metrics | null;
  curves: Record<string, Pt[]>; drawdown: Pt[];
  assets: { symbol: string; name: string; currency: string | null; fx: string | null; first_date: string; weight: number;
            annualized_return: number; annualized_volatility: number; cagr: number; max_drawdown: number; sharpe: number | null;
            beta: number | null; risk_contribution: number }[];
  correlation: { symbols: string[]; matrix: number[][] };
  annual_returns: { year: number; portfolio: number; equal_weight: number; benchmark?: number; partial: boolean }[];
}
export interface PStat { return: number; volatility: number; sharpe: number | null; weights: number[]; outside_bounds?: boolean }
export interface OptimizeResponse {
  start: string; end: string; days: number; symbols: string[];
  assets: { symbol: string; name: string; return: number; volatility: number; fx: string | null }[];
  risk_free: number; min_weight: number; max_weight: number;
  min_variance: PStat | null; max_sharpe: PStat | null; equal_weight: PStat; current?: PStat;
  frontier: PStat[]; simulated: { volatility: number; return: number }[];
  backtest: Record<string, { curve: Pt[]; metrics: Metrics }>;
}
