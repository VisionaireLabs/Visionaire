import type { statsStripModel } from "./siteStats";

type StripStats = ReturnType<typeof statsStripModel>;

type Item = {
  key: string;
  label: string;
  href?: string;
  external?: boolean;
  current?: "mind";
  title?: (stats: StripStats) => string | undefined;
  value: (stats: StripStats) => string | number;
};

const HOME_ITEMS: Item[] = [
  { key: "days", label: "days alive", value: (s) => s.days },
  { key: "mind", label: "mind", href: "/mind", title: (s) => s.mindTitle, value: (s) => s.mind || "·" },
  { key: "contemplations", label: "contemplations", href: "#contemplations", value: (s) => s.contemplations || "·" },
  { key: "dreams", label: "dreams", href: "#dreams", value: (s) => s.dreams || "·" },
  { key: "creations", label: "creations", href: "#creations", value: (s) => s.creations },
  { key: "trades", label: "trade calls", href: "https://brain.visionaire.live/trading", external: true, value: (s) => s.tradeCalls === null ? "·" : s.tradeCalls },
];

const INNER_ITEMS: Item[] = [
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
  variant = "inner",
}: {
  stats: StripStats;
  current?: "mind" | "wallet";
  variant?: "home" | "inner";
}) {
  const items = variant === "home" ? HOME_ITEMS : INNER_ITEMS;
  return (
    <nav
      id={variant === "home" ? "home-stats" : "site-stats-strip"}
      aria-label="site stats"
      className="flex w-full"
    >
      {items.map((item) => {
        const active = variant === "inner" && item.current === current;
        const body = (
          <>
            <div
              className="text-[20px] sm:text-[28px] font-medium text-[var(--color-bright)] tracking-tight"
              style={{ fontFamily: '"IBM Plex Mono", ui-monospace, monospace', fontWeight: 500 }}
            >
              {item.value(stats)}
            </div>
            <div
              className="text-[6px] sm:text-[9px] uppercase tracking-normal sm:tracking-[1px] mt-1 leading-tight"
              style={{
                fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                fontWeight: 300,
                color: active ? "#ffffff" : "var(--color-dim)",
                textDecoration: active ? "underline" : "none",
                textUnderlineOffset: 3,
              }}
            >
              {item.label}
            </div>
          </>
        );
        const className = "flex-1 min-w-0 text-center px-0.5 hover:opacity-80 transition-opacity";
        if (!item.href) {
          return <div key={item.key} className={className}>{body}</div>;
        }
        return (
          <a
            key={item.key}
            href={item.href}
            title={item.title?.(stats)}
            aria-current={active ? "page" : undefined}
            className={className}
            {...(item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          >
            {body}
          </a>
        );
      })}
    </nav>
  );
}
