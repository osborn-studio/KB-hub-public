// Adapted for this source release. No third-party branding or artwork.
const TITLES = { daily: "日报", weekly: "周报", monthly: "月报", archive: "归档" } as const;

export function Nameplate({ which, className = "" }: { which: keyof typeof TITLES; className?: string }) {
  return <span className={className}>{TITLES[which]}</span>;
}
