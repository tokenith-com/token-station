import type { ReactNode } from "react";

const segmentColors = ["var(--accent)", "var(--accent-2)", "var(--ink-4)"];

export function OverviewDonut({ rows, children }: { rows: { id: string; percent: number }[]; children: ReactNode }) {
  let offset = 0;
  return (
    <div className="overview-donut">
      <svg className="overview-donut-ring" viewBox="0 0 126 126" aria-hidden="true" fill="none" strokeWidth="22">
        <circle cx="63" cy="63" r="52" stroke="var(--surface-3)" />
        {rows.map(({ id, percent }, index) => {
          const start = offset;
          const length = Math.max(0, Math.min(percent, 100 - start));
          offset += length;
          return length > 0 ? <circle key={id} cx="63" cy="63" r="52" pathLength="100"
            stroke={segmentColors[index] ?? "var(--border-strong)"} strokeDasharray={`${length} 100`} strokeDashoffset={-start} /> : null;
        })}
      </svg>
      {children}
    </div>
  );
}
