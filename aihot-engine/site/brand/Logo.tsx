// Neutral typography for the public source edition.
import { SITE } from "../site.ts";

export function Wordmark({ size = 24, className = "", title = SITE.name }: { size?: number; className?: string; title?: string }) {
  return <span className={className} style={{ fontSize: size }}>{title}</span>;
}

export function RingMark({ className = "", spinning = false }: { className?: string; spinning?: boolean }) {
  return <span className={className} aria-hidden="true" data-spinning={spinning}>○</span>;
}
