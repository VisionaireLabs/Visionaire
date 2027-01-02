import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Same addresses and net-worth math as /wallet. A failed live read returns
// null so the home page can show a dash instead of a zero or a stale total.
const ADDRESSES = {
  solana: "dnPzu56bWsomKt2h6mBayYwcfNWjsuxoaZZDNaYnuLS",
  trading: "4PADmWXkfamWosUs8N4g7TvWKVsKTmaPb9zZc85THr2K",
  base: "0xc73b84C2015c2EE9B8bF8955533802226e9D239C",
  bitcoin: "bc1p778g7uxtkg2jvu9fct5ugxhwq6dfvf9hfu8my0weyfu8vfuntm7qfnwj8f",
  cdpHot: "0x2EbE2BDB68845B456667D779BC01d198bed287A3",
} as const;

const VISIONAIRE_TOKEN_MINT = "YBnTi7GSU2E8vwcoqVcKCRurFafbSRcNfG3kPFRWQuv";
const USDC_SOLANA = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PUMP_MINT = "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn";

export type HomeWalletSummary = {
  netWorth: number;
  liquid: number;
  vesting: number;
  staked: number;
  lp: number;
};

async function safeFetch<T>(url: string, opts?: RequestInit): Promise<T | null> {
  try {
    const r = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      ...opts,
    });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

async function readSolana(address: string): Promise<{ sol: number; tokens: { mint: string; amount: number }[] } | null> {
  const rpc = "https://api.mainnet-beta.solana.com";
  const headers = { "Content-Type": "application/json" };
  const solRes = await safeFetch<{ result?: { value?: number } }>(rpc, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBalance", params: [address] }),
  });
  const tokenRes = await safeFetch<{
    result?: { value?: Array<{ account?: { data?: { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number } } } } } }> };
  }>(rpc, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "getTokenAccountsByOwner",
      params: [address, { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }, { encoding: "jsonParsed" }],
    }),
  });
  if (typeof solRes?.result?.value !== "number" || !Array.isArray(tokenRes?.result?.value)) return null;
  const tokens = [];
  for (const acc of tokenRes.result.value) {
    const info = acc?.account?.data?.parsed?.info;
    const amount = info?.tokenAmount?.uiAmount ?? 0;
    if (!info?.mint || amount <= 0) continue;
    tokens.push({ mint: info.mint, amount });
  }
  return { sol: solRes.result.value / 1e9, tokens };
}

async function readBase(address: string): Promise<{ eth: number; usdc: number } | null> {
  const rpc = "https://mainnet.base.org";
  const headers = { "Content-Type": "application/json" };
  const ethRes = await safeFetch<{ result?: string }>(rpc, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [address, "latest"] }),
  });
  const data = "0x70a08231" + address.slice(2).padStart(64, "0").toLowerCase();
  const usdcRes = await safeFetch<{ result?: string }>(rpc, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "eth_call",
      params: [{ to: USDC_BASE, data }, "latest"],
    }),
  });
  if (!ethRes?.result || !usdcRes?.result) return null;
  return {
    eth: Number(BigInt(ethRes.result)) / 1e18,
    usdc: usdcRes.result === "0x" ? 0 : Number(BigInt(usdcRes.result)) / 1e6,
  };
}

async function readBitcoin(): Promise<number | null> {
  const data = await safeFetch<{
    chain_stats?: { funded_txo_sum: number; spent_txo_sum: number };
    mempool_stats?: { funded_txo_sum: number; spent_txo_sum: number };
  }>(`https://mempool.space/api/address/${ADDRESSES.bitcoin}`);
  if (!data?.chain_stats || !data.mempool_stats) return null;
  const sats =
    data.chain_stats.funded_txo_sum -
    data.chain_stats.spent_txo_sum +
    data.mempool_stats.funded_txo_sum -
    data.mempool_stats.spent_txo_sum;
  return sats / 1e8;
}

async function readPrices(): Promise<{ sol: number; eth: number; btc: number } | null> {
  const data = await safeFetch<{
    solana?: { usd?: number };
    ethereum?: { usd?: number };
    bitcoin?: { usd?: number };
  }>("https://api.coingecko.com/api/v3/simple/price?ids=solana,ethereum,bitcoin&vs_currencies=usd");
  if (!data?.solana?.usd || !data.ethereum?.usd || !data.bitcoin?.usd) return null;
  return { sol: data.solana.usd, eth: data.ethereum.usd, btc: data.bitcoin.usd };
}

type OrcaLp = {
  liquidityRaw: string;
  sqrtPriceX64Raw: string;
  isFullRange: boolean;
};

function orcaAmounts(lp: OrcaLp): { amountA: number; amountB: number } | null {
  if (!lp.isFullRange) return null;
  const L = BigInt(lp.liquidityRaw);
  const sqrtP = BigInt(lp.sqrtPriceX64Raw);
  const Q64 = BigInt(1) << BigInt(64);
  return {
    amountA: Number((L * Q64) / sqrtP) / 1e6,
    amountB: Number((L * sqrtP) / Q64) / 1e6,
  };
}

export async function loadHomeWalletSummary(): Promise<HomeWalletSummary | null> {
  try {
    const [solana, trading, baseTreasury, baseHot, btc, prices, audit] = await Promise.all([
      readSolana(ADDRESSES.solana),
      readSolana(ADDRESSES.trading),
      readBase(ADDRESSES.base),
      readBase(ADDRESSES.cdpHot),
      readBitcoin(),
      readPrices(),
      safeFetch<Array<{ id: string; usdPrice?: number }>>(
        `https://datapi.jup.ag/v1/assets/search?query=${VISIONAIRE_TOKEN_MINT}`,
      ),
    ]);
    const vestingRaw = await readFile(join(process.cwd(), "public", "vesting.json"), "utf-8");
    const vesting = JSON.parse(vestingRaw) as {
      streams?: Array<{ depositedRaw: string; decimals?: number }>;
      staking?: Array<{ amountRaw: string; decimals: number }>;
      orcaLp?: OrcaLp | null;
    };
    const hit = Array.isArray(audit) ? (audit.find((row) => row.id === VISIONAIRE_TOKEN_MINT) ?? audit[0]) : null;
    const visionairePrice = hit?.usdPrice;
    if (!solana || !trading || !baseTreasury || !baseHot || btc === null || !prices || !visionairePrice) return null;

    const visionaireHolding = solana.tokens.find((token) => token.mint === VISIONAIRE_TOKEN_MINT);
    const tradingUsdc = trading.tokens.find((token) => token.mint === USDC_SOLANA);
    const tradingVisionaire = trading.tokens.find((token) => token.mint === VISIONAIRE_TOKEN_MINT);
    const liquid =
      solana.sol * prices.sol +
      trading.sol * prices.sol +
      (tradingUsdc?.amount ?? 0) +
      baseTreasury.eth * prices.eth +
      baseTreasury.usdc +
      baseHot.eth * prices.eth +
      baseHot.usdc +
      btc * prices.btc +
      (visionaireHolding?.amount ?? 0) * visionairePrice +
      (tradingVisionaire?.amount ?? 0) * visionairePrice;

    const vestedTokens = (vesting.streams ?? []).reduce((sum, stream) => {
      const div = Math.pow(10, stream.decimals || 6);
      return sum + Number(BigInt(stream.depositedRaw)) / div;
    }, 0);
    const stakedTokens = (vesting.staking ?? []).reduce((sum, stake) => {
      const div = Math.pow(10, stake.decimals);
      return sum + Number(BigInt(stake.amountRaw)) / div;
    }, 0);
    const vestingUsd = vestedTokens * visionairePrice;
    const stakedUsd = stakedTokens * visionairePrice;

    let lp = 0;
    if (vesting.orcaLp) {
      const amounts = orcaAmounts(vesting.orcaLp);
      if (!amounts) return null;
      const pump = await safeFetch<{ data?: Record<string, { price?: string }> }>(
        `https://lite-api.jup.ag/price/v2?ids=${PUMP_MINT}`,
      );
      // /wallet treats a missing PUMP quote as 0 rather than dropping the LP line.
      const pumpPrice = pump ? Number(pump.data?.[PUMP_MINT]?.price ?? 0) : 0;
      lp = amounts.amountA * visionairePrice + amounts.amountB * (Number.isFinite(pumpPrice) ? pumpPrice : 0);
    }

    return {
      netWorth: liquid + vestingUsd + stakedUsd + lp,
      liquid,
      vesting: vestingUsd,
      staked: stakedUsd,
      lp,
    };
  } catch {
    return null;
  }
}
