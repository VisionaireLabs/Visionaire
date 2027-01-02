export type TradeSkip = {
  date: string;
  hour: string;
  symbol: string;
  price_at_decision?: number;
  reason?: string;
  skipped_by?: string;
  status?: string;
  score?: string;
  move_24h_pct?: number;
};

export type TradeOutcome = {
  date: string;
  hour: string;
  symbol: string;
  outcome?: string;
};

export type TradeLoss = {
  date?: string;
  symbol?: string;
  lesson?: string;
};

export type TradingSummary = {
  total: number;
  skips: number;
  tradesTaken: number;
  graded: number;
  goodNo: number;
  missed: number;
  biggestMiss: { symbol: string; move: number } | null;
  hitTarget: number;
  hitStop: number;
  open: number;
  lessons: number;
  featured: (TradeSkip & { outcome?: string }) | null;
};

const DATA_BASE = process.env.TRADING_DATA_BASE || "https://brain.visionaire.live/trading/data";

async function readJson(file: string): Promise<unknown | null> {
  try {
    const res = await fetch(`${DATA_BASE}/${file}`, { next: { revalidate: 3600 } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function when(row: { date?: string; hour?: string }) {
  return `${row.date ?? ""} ${row.hour ?? ""}`;
}

export function summarizeTrading(
  skips: TradeSkip[] | null,
  outcomes: TradeOutcome[] | null,
  losses: TradeLoss[] | null,
): TradingSummary | null {
  if (!skips || !outcomes || !losses) return null;
  const graded = skips.filter((row) => typeof row.score === "string" && row.score.length > 0);
  const misses = graded.filter((row) => row.score === "missed" && Number.isFinite(row.move_24h_pct));
  const biggest = misses.reduce<TradeSkip | null>((best, row) => {
    if (!best || (row.move_24h_pct ?? -Infinity) > (best.move_24h_pct ?? -Infinity)) return row;
    return best;
  }, null);
  const featuredSource = [...graded]
    .filter((row) => typeof row.reason === "string" && row.reason.trim())
    .sort((a, b) => when(b).localeCompare(when(a)))[0] ?? null;
  const outcome = featuredSource
    ? outcomes.find((row) => row.date === featuredSource.date && row.hour === featuredSource.hour && row.symbol === featuredSource.symbol)
    : null;
  const outcomeCounts = { hitTarget: 0, hitStop: 0, open: 0 };
  for (const row of outcomes) {
    if (row.outcome === "hit target" || row.outcome === "target") outcomeCounts.hitTarget += 1;
    else if (row.outcome === "hit stop" || row.outcome === "stop") outcomeCounts.hitStop += 1;
    else if (row.outcome === "open") outcomeCounts.open += 1;
  }
  return {
    total: skips.length,
    skips: skips.filter((row) => row.status === "skip").length,
    tradesTaken: skips.filter((row) => row.status && row.status !== "skip").length,
    graded: graded.length,
    goodNo: graded.filter((row) => row.score === "good no").length,
    missed: graded.filter((row) => row.score === "missed").length,
    biggestMiss: biggest && Number.isFinite(biggest.move_24h_pct)
      ? { symbol: biggest.symbol, move: biggest.move_24h_pct as number }
      : null,
    hitTarget: outcomeCounts.hitTarget,
    hitStop: outcomeCounts.hitStop,
    open: outcomeCounts.open,
    lessons: losses.length,
    featured: featuredSource ? { ...featuredSource, outcome: outcome?.outcome } : null,
  };
}

export async function loadTradingSummary(): Promise<TradingSummary | null> {
  const [skips, outcomes, losses] = await Promise.all([
    readJson("skips.json"),
    readJson("outcomes.json"),
    readJson("losses.json"),
  ]);
  if (!Array.isArray(skips) || !Array.isArray(outcomes) || !Array.isArray(losses)) return null;
  return summarizeTrading(skips as TradeSkip[], outcomes as TradeOutcome[], losses as TradeLoss[]);
}
