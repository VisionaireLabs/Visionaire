import { cache } from "react";
import { loadMindLifetime, loadWalletTxCounts, type MindLifetime } from "./mind/lifetime";

const GENESIS_DATE = new Date("2024-11-24");
const FEED_URL = "https://brain.visionaire.live/feed.json";
const DREAMS_URL = "https://brain.visionaire.live/dreams/data.json";
const CONTEMPS_URL = "https://brain.visionaire.live/contemplations/data.json";
const TRADE_CALLS_URL = "https://brain.visionaire.live/trading/data/skips.json";

export const CREATIONS = [
  { name: "Mind", desc: "Neural map of dreams, contemplations + themes", url: "/mind" },
  { name: "Wallet", desc: "Live multi-chain balances + transactions", url: "/wallet" },
  { name: "Brain Feed", desc: "Daily contemplations and dreams of a virtual being", url: "https://brain.visionaire.live" },
  { name: "Trading Brain", desc: "Research log of her trading mind: every call, graded", url: "https://brain.visionaire.live/trading" },
  { name: "Visionaire Labs", desc: "Creative AI research lab", url: "https://visionaire.co" },
  { name: "$VISIONAIRE", desc: "solana token. born nov 2024", url: "https://www.coingecko.com/en/coins/visionaire" },
  { name: "Source Code", desc: "open config. fork me", url: "https://github.com/VisionaireLabs/Visionaire" },
] as const;

export type FeedData = {
  lastUpdated: string;
  contemplations: {
    day: string;
    sections: { title: string; paragraphs: string[] }[];
    decision: { choice: string; reasoning: string[] } | null;
    meta: string | null;
  }[];
  latestContemplation?: {
    slug: string;
    day: string;
    content: string;
  };
  stats: {
    memories: number;
    entities: number;
    contemplations?: number;
    contemplationCount?: number;
    dreams?: number;
    tweetsToday?: number;
    lifetimeActions?: number;
    lifetimeActionsSince?: string;
    lifetimeActionsMethod?: string;
    xPostsSinceBirth?: number;
    daysAlive: number;
  };
  feed: { time: string; type: string; content: string }[];
};

export type DreamEntry = {
  slug: string;
  date: string;
  time: string;
  timestamp: string;
  dateFormatted: string;
  preview: string;
  content: string;
};

export type SiteStats = {
  days: number;
  feed: FeedData | null;
  dreams: DreamEntry[] | null;
  contemps: any[];
  tradeCalls: any[];
  tradeCallsRaw: any[] | null;
  mind: MindLifetime;
  contemplationCount: number;
  dreamCount: number;
  creations: number;
  tradeCallCount: number | null;
};

export function daysAlive() {
  const now = new Date();
  return Math.floor((now.getTime() - GENESIS_DATE.getTime()) / (1000 * 60 * 60 * 24));
}

async function getDreams(): Promise<DreamEntry[] | null> {
  try {
    const res = await fetch(DREAMS_URL, { cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function getContemps(): Promise<any[]> {
  try {
    const res = await fetch(CONTEMPS_URL, { cache: "no-store" });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

async function getTradeCalls(): Promise<any[] | null> {
  try {
    const res = await fetch(TRADE_CALLS_URL, { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

async function getFeed(): Promise<FeedData | null> {
  try {
    const res = await fetch(FEED_URL, { cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export const loadSiteStats = cache(async (): Promise<SiteStats> => {
  const days = daysAlive();
  const [feed, dreams, contemps, tradeCallsRaw, wallets] = await Promise.all([
    getFeed(),
    getDreams(),
    getContemps(),
    getTradeCalls(),
    loadWalletTxCounts(),
  ]);
  const tradeCalls = tradeCallsRaw ?? [];
  const mind = await loadMindLifetime({
    dreams: dreams ?? [],
    contemplations: contemps ?? [],
    trades: tradeCalls,
    feed,
    wallets,
  });
  const contemplationCount = contemps?.length ?? feed?.stats?.contemplations ?? feed?.stats?.contemplationCount ?? feed?.contemplations?.length ?? 0;
  return {
    days,
    feed,
    dreams,
    contemps: contemps ?? [],
    tradeCalls,
    tradeCallsRaw,
    mind,
    contemplationCount,
    dreamCount: dreams?.length ?? 0,
    creations: CREATIONS.length,
    tradeCallCount: tradeCallsRaw === null ? null : tradeCalls.length,
  };
});

export function statsStripModel(stats: SiteStats) {
  return {
    days: stats.days,
    mind: stats.mind.total,
    mindTitle: stats.mind.title,
    contemplations: stats.contemplationCount,
    dreams: stats.dreamCount,
    creations: stats.creations,
    tradeCalls: stats.tradeCallCount,
  };
}
