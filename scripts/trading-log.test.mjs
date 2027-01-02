import { describe, expect, it } from "vitest";
import { summarizeTrading } from "../src/app/tradingLog.ts";

describe("summarizeTrading", () => {
  it("returns null when a trading file is missing", () => {
    expect(summarizeTrading(null, [], [])).toBeNull();
  });

  it("counts skips, grades, paper outcomes, and the latest reasoned skip", () => {
    const summary = summarizeTrading(
      [
        {
          date: "2026-12-30",
          hour: "12:50",
          symbol: "NEAR",
          status: "skip",
          score: "missed",
          move_24h_pct: 15.86,
          reason: "A weak",
          skipped_by: "two-point check",
          price_at_decision: 2.28,
        },
        {
          date: "2027-01-01",
          hour: "17:57",
          symbol: "ZEC",
          status: "skip",
          score: "good no",
          move_24h_pct: -13.24,
          reason: "A fails",
          skipped_by: "two-point check",
          price_at_decision: 1018.69,
        },
      ],
      [
        { date: "2026-12-30", hour: "12:50", symbol: "NEAR", outcome: "open" },
        { date: "2027-01-01", hour: "17:57", symbol: "ZEC", outcome: "open" },
      ],
      [{ symbol: "IRA", lesson: "check age" }],
    );
    expect(summary?.total).toBe(2);
    expect(summary?.skips).toBe(2);
    expect(summary?.tradesTaken).toBe(0);
    expect(summary?.goodNo).toBe(1);
    expect(summary?.missed).toBe(1);
    expect(summary?.biggestMiss).toEqual({ symbol: "NEAR", move: 15.86 });
    expect(summary?.open).toBe(2);
    expect(summary?.lessons).toBe(1);
    expect(summary?.featured?.symbol).toBe("ZEC");
    expect(summary?.featured?.outcome).toBe("open");
  });
});
