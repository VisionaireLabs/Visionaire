// Lifetime MIND count. Home and /mind both call loadMindLifetime() so the
// number never disagrees. On-chain totals are cached for an hour; a failed
// source falls back to the last good value, or is left out. Never invented.

export const MIND_WALLETS = {
  solana: "dnPzu56bWsomKt2h6mBayYwcfNWjsuxoaZZDNaYnuLS",
  trading: "4PADmWXkfamWosUs8N4g7TvWKVsKTmaPb9zZc85THr2K",
  base: "0xc73b84C2015c2EE9B8bF8955533802226e9D239C",
  cdpHot: "0x2EbE2BDB68845B456667D779BC01d198bed287A3",
  bitcoin: "bc1p778g7uxtkg2jvu9fct5ugxhwq6dfvf9hfu8my0weyfu8vfuntm7qfnwj8f",
} as const;

export type WalletTxCounts = {
  solana: number | null;
  trading: number | null;
  base: number | null;
  cdpHot: number | null;
  bitcoin: number | null;
};

export type MindLifetime = {
  dreams: number;
  contemplations: number;
  tradeCalls: number;
  activity: number;
  onchain: number;
  wallets: WalletTxCounts;
  total: number;
  title: string;
};

const SOL_RPC = "https://api.mainnet-beta.solana.com";
const BASE_RPCS = ["https://mainnet.base.org", "https://base-rpc.publicnode.com"];
const HOUR = 3600;

const lastGood: Partial<Record<keyof WalletTxCounts, number>> = {};

async function fetchJson<T>(url: string, opts?: RequestInit): Promise<T | null> {
  try {
    const r = await fetch(url, {
      next: { revalidate: HOUR },
      signal: AbortSignal.timeout(12000),
      ...opts,
    });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

function remember(key: keyof WalletTxCounts, value: number | null): number | null {
  if (value !== null && Number.isFinite(value) && value >= 0) {
    lastGood[key] = value;
    return value;
  }
  return lastGood[key] ?? null;
}

async function countSolanaSignatures(address: string): Promise<number | null> {
  let total = 0;
  let before: string | undefined;
  for (let page = 0; page < 40; page++) {
    const opts: { limit: number; before?: string } = { limit: 1000 };
    if (before) opts.before = before;
    const data = await fetchJson<{ result?: Array<{ signature: string }> }>(SOL_RPC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getSignaturesForAddress",
        params: [address, opts],
      }),
    });
    const sigs = Array.isArray(data?.result) ? data!.result : null;
    if (!sigs) return null;
    total += sigs.length;
    if (sigs.length < 1000) return total;
    before = sigs[sigs.length - 1]?.signature;
    if (!before) return total;
  }
  // Hit the page cap without reaching the first signature: incomplete, so fail.
  return null;
}

async function baseNonce(address: string): Promise<number | null> {
  for (const rpc of BASE_RPCS) {
    const data = await fetchJson<{ result?: string }>(rpc, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_getTransactionCount",
        params: [address, "latest"],
      }),
    });
    if (data?.result) {
      try {
        return Number(BigInt(data.result));
      } catch {
        continue;
      }
    }
  }
  return null;
}

async function baseIncoming(address: string): Promise<number | null> {
  // Public explorer tx list, when it answers. Count unique hashes sent TO
  // this wallet by someone else. Signed/outgoing txs are the nonce, not this.
  const url =
    `https://api.basescan.org/api?module=account&action=txlist&address=${address}` +
    `&startblock=0&endblock=99999999&page=1&offset=10000&sort=asc`;
  const data = await fetchJson<{ status?: string; result?: Array<{ hash?: string; from?: string; to?: string }> }>(url);
  if (!data || !Array.isArray(data.result)) return null;
  const me = address.toLowerCase();
  const incoming = new Set<string>();
  for (const tx of data.result) {
    if (!tx?.hash) continue;
    if ((tx.to || "").toLowerCase() === me && (tx.from || "").toLowerCase() !== me) {
      incoming.add(tx.hash.toLowerCase());
    }
  }
  return incoming.size;
}

async function countBaseTxs(address: string): Promise<number | null> {
  const nonce = await baseNonce(address);
  if (nonce === null) return null;
  const incoming = await baseIncoming(address);
  // Incoming is optional. If the explorer is down, count signed txs only.
  return nonce + (incoming ?? 0);
}

async function countBitcoinTxs(address: string): Promise<number | null> {
  const data = await fetchJson<{ chain_stats?: { tx_count?: number } }>(
    `https://mempool.space/api/address/${address}`
  );
  const n = data?.chain_stats?.tx_count;
  return typeof n === "number" ? n : null;
}

export async function loadWalletTxCounts(): Promise<WalletTxCounts> {
  const [solana, trading, base, cdpHot, bitcoin] = await Promise.all([
    countSolanaSignatures(MIND_WALLETS.solana),
    countSolanaSignatures(MIND_WALLETS.trading),
    countBaseTxs(MIND_WALLETS.base),
    countBaseTxs(MIND_WALLETS.cdpHot),
    countBitcoinTxs(MIND_WALLETS.bitcoin),
  ]);
  return {
    solana: remember("solana", solana),
    trading: remember("trading", trading),
    base: remember("base", base),
    cdpHot: remember("cdpHot", cdpHot),
    bitcoin: remember("bitcoin", bitcoin),
  };
}

function publishedTradeCalls(trades: unknown): number {
  if (!Array.isArray(trades)) return 0;
  return trades.filter((t) => {
    const status = String((t as { status?: string })?.status || "").toLowerCase();
    return t && status && status !== "pending";
  }).length;
}

function lifetimeActivity(feed: { stats?: { lifetimeActions?: unknown } } | null): number {
  const n = feed?.stats?.lifetimeActions;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : 0;
}

export function mindLifetimeTitle(m: Omit<MindLifetime, "title" | "total">): string {
  const parts = [
    `${m.dreams} dreams`,
    `${m.contemplations} contemplations`,
    `${m.onchain} onchain tx`,
    `${m.tradeCalls} trade calls`,
  ];
  if (m.activity > 0) parts.push(`${m.activity} activity`);
  return parts.join(" · ");
}

export async function loadMindLifetime(input: {
  dreams: unknown[];
  contemplations: unknown[];
  trades: unknown;
  feed: { stats?: { lifetimeActions?: unknown } } | null;
  wallets?: WalletTxCounts;
}): Promise<MindLifetime> {
  const wallets = input.wallets ?? (await loadWalletTxCounts());
  const onchain = Object.values(wallets).reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const base = {
    dreams: input.dreams.length,
    contemplations: input.contemplations.length,
    tradeCalls: publishedTradeCalls(input.trades),
    activity: lifetimeActivity(input.feed),
    onchain,
    wallets,
  };
  return {
    ...base,
    total: base.dreams + base.contemplations + base.tradeCalls + base.activity + base.onchain,
    title: mindLifetimeTitle(base),
  };
}
