import type { statsStripModel } from "./siteStats";

type StripStats = ReturnType<typeof statsStripModel>;

const ITEMS: {
  key: string;
  label: string;
  href: string;
  external?: boolean;
  current?: "mind";
  title?: (stats: StripStats) => string | undefined;
  value: (stats: StripStats) => string | number;
}[] = [
  { key: "days", label: "days alive", href: "/", value: (s) => s.days },
  { key: "mind", label: "mind", href: "/mind", current: "mind", title: (s) => s.mindTitle, value: (s) => s.mind || "·" },
  { key: "contemplations", label: "contemplations", href: "https://brain.visionaire.live/#contemplations", external: true, value: (s) => s.contemplations || "·" },
  { key: "dreams", label: "dreams", href: "https://brain.visionaire.live/#dreams", external: true, value: (s) => s.dreams || "·" },
  { key: "creations", label: "creations", href: "/#creations", value: (s) => s.creations },
  { key: "trades", label: "trade calls", href: "https://brain.visionaire.live/trading", external: true, value: (s) => s.tradeCalls === null ? "·" : s.tradeCalls },
];

export default function StatsStrip({
  stats,
  current,
}: {
  stats: StripStats;
  current?: "mind" | "wallet";
}) {
  return (
    <nav
      id="site-stats-strip"
      aria-label="site stats"
      style={{
        display: "flex",
        flexWrap: "nowrap",
        alignItems: "flex-end",
        gap: 0,
        overflowX: "auto",
        overflowY: "hidden",
        WebkitOverflowScrolling: "touch",
        fontFamily: "var(--font-mono)",
        pointerEvents: "auto",
      }}
    >
      {ITEMS.map((item) => {
        const active = item.current && item.current === current;
        return (
          <a
            key={item.key}
            href={item.href}
            title={item.title?.(stats)}
            aria-current={active ? "page" : undefined}
            {...(item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            style={{
              flex: "1 0 auto",
              minWidth: 72,
              textAlign: "center",
              textDecoration: "none",
              padding: "0 8px 2px",
              borderBottom: active ? "1px solid #ccc" : "1px solid transparent",
              color: "inherit",
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 500, letterSpacing: "-0.02em", color: active ? "#fff" : "#f0f0f0", lineHeight: 1.2 }}>
              {item.value(stats)}
            </div>
            <div style={{ fontSize: 11, fontWeight: 400, letterSpacing: "1px", textTransform: "uppercase", color: active ? "#ccc" : "#8a8a8a", marginTop: 3, whiteSpace: "nowrap" }}>
              {item.label}
            </div>
          </a>
        );
      })}
    </nav>
  );
}
