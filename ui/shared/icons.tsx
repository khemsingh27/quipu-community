// Stroke-icon set for /internal/db, matching the reference design's exact
// path data — plain `currentColor` SVGs so they pick up surrounding text
// color (including hover states) for free.

function Svg({ children, size = 15 }: { children: React.ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

export function SearchIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <circle cx={11} cy={11} r={7} />
      <path d="M21 21l-4.3-4.3" />
    </Svg>
  );
}

export function FilterIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <path d="M3 5h18l-7 8.5V20l-4-2v-4.5L3 5z" />
    </Svg>
  );
}

export function TableIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <rect x={3} y={4} width={18} height={16} rx={2} />
      <path d="M3 9h18M3 14.5h18M9 4v16" />
    </Svg>
  );
}

export function SqlIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <path d="M4 7l4 5-4 5M12 17h8" />
    </Svg>
  );
}

export function CommandIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <path d="M15 6a3 3 0 1 1 3 3h-3V6zM9 6a3 3 0 1 0-3 3h3V6zM15 18a3 3 0 1 0 3-3h-3v3zM9 18a3 3 0 1 1-3-3h3v3zM9 9h6v6H9z" />
    </Svg>
  );
}

export function ErIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <rect x={3} y={3} width={7} height={7} rx={1} />
      <rect x={14} y={14} width={7} height={7} rx={1} />
      <path d="M10 6.5h4M6.5 10v4M17.5 14v-4" />
    </Svg>
  );
}

export function HandIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <path d="M7 11V7.2a1.6 1.6 0 0 1 3.2 0V11" />
      <path d="M10.2 10V5.8a1.6 1.6 0 0 1 3.2 0V11" />
      <path d="M13.4 10.5V7a1.6 1.6 0 0 1 3.2 0v5" />
      <path d="M16.6 11.5V10a1.6 1.6 0 0 1 3.2 0v3.2c0 4.1-2.7 6.8-6.7 6.8h-1.2a6 6 0 0 1-4.8-2.4L4 13.7a1.7 1.7 0 0 1 2.5-2.3l2.1 2.1" />
    </Svg>
  );
}

export function PlusIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

export function DownloadIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <path d="M12 3v12M7 11l5 4 5-4M5 21h14" />
    </Svg>
  );
}

export function UploadIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <path d="M12 21V9M7 13l5-4 5 4M5 3h14" />
    </Svg>
  );
}

export function MoreIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <circle cx="12" cy="5" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.4" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function RefreshIcon(props: { size?: number }) {
  return (
    <Svg {...props}>
      <path d="M4 12a8 8 0 0 1 14-5.3L21 9M20 12a8 8 0 0 1-14 5.3L3 15M21 4v5h-5M3 20v-5h5" />
    </Svg>
  );
}

export function RunIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M6 4l14 8-14 8z" />
    </svg>
  );
}

export function XIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function TrashIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3" />
    </Svg>
  );
}

export function CheckIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

// Tiny bold tick for custom checkboxes.
export function TickIcon({ size = 10 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

export function SunIcon({ size = 16 }: { size?: number }) {
  return (
    <Svg size={size}>
      <circle cx={12} cy={12} r={4} />
      <path d="M12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19" />
    </Svg>
  );
}

export function MoonIcon({ size = 16 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
    </Svg>
  );
}

export function ChevronUpIcon({ size = 15 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M6 15l6-6 6 6" />
    </Svg>
  );
}

export function HistoryIcon({ size = 15 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 4v4h4" />
      <path d="M12 8v4l3 2" />
    </Svg>
  );
}

export function FormatIcon({ size = 15 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M4 6h12M4 10h16M4 14h10M4 18h14" />
      <path d="M18 4l2 2-2 2" />
    </Svg>
  );
}

export function BookOpenIcon({ size = 15 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v17H6.5A2.5 2.5 0 0 0 4 22z" />
      <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v17h4.5A2.5 2.5 0 0 1 20 22z" />
    </Svg>
  );
}

export function SplitVerticalIcon({ size = 15 }: { size?: number }) {
  return (
    <Svg size={size}>
      <rect x={3} y={4} width={18} height={16} rx={2} />
      <path d="M12 4v16" />
    </Svg>
  );
}

export function SplitHorizontalIcon({ size = 15 }: { size?: number }) {
  return (
    <Svg size={size}>
      <rect x={3} y={4} width={18} height={16} rx={2} />
      <path d="M3 12h18" />
    </Svg>
  );
}

export function PinIcon({ size = 13 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M14 4l6 6M12 6l6 6-4 4-6-6zM8 14l-4 4M4 20l4-4" />
    </Svg>
  );
}

export function CopyIcon({ size = 13 }: { size?: number }) {
  return (
    <Svg size={size}>
      <rect x={8} y={8} width={11} height={11} rx={2} />
      <path d="M5 15H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" />
    </Svg>
  );
}

export function ReopenIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M4 7v5h5" />
      <path d="M4.7 12A7.5 7.5 0 1 0 7 6.7L4 9.7" />
    </Svg>
  );
}

// Oversized, thin-stroke table glyph for the "no rows" empty state.
export function EmptyTableIcon({ size = 42 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x={3} y={4} width={18} height={16} rx={2} />
      <path d="M3 9h18M9 4v16" />
    </svg>
  );
}

export function PlugIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M9 2v5M15 2v5M7 7h10v4a5 5 0 0 1-5 5 5 5 0 0 1-5-5V7Z" />
      <path d="M12 16v3M9 22h6" />
    </Svg>
  );
}

export function KeyIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <circle cx={8} cy={15} r={4} />
      <path d="M11 12l8-8M16 4l3 3M13.5 6.5l2.5 2.5" />
    </Svg>
  );
}

export function LockIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <rect x={5} y={11} width={14} height={9} rx={2} />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </Svg>
  );
}

export function UnlockIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <rect x={5} y={11} width={14} height={9} rx={2} />
      <path d="M8 11V8a4 4 0 0 1 7.5-2" />
    </Svg>
  );
}

export function ContainerIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
      <path d="M4 7.5l8 4.5 8-4.5M12 12v9" />
    </Svg>
  );
}

export function ServerIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <rect x={3} y={4} width={18} height={7} rx={1.6} />
      <rect x={3} y={13} width={18} height={7} rx={1.6} />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </Svg>
  );
}

export function SparkleIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" />
      <path d="M19 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z" />
    </Svg>
  );
}

// quipu's own brand mark (see brand/README.md) — one primary cord, three
// pendant cords, four knots. Unlike the currentColor icons above, this draws
// with the studio's own theme tokens directly (--st-accent already matches
// the brand's Cord Indigo in both .studio-dark and .studio-light, so this
// re-colors correctly with zero tone/variant prop needed).
export function QuipuMarkIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden>
      <path d="M8 13h32" stroke="var(--st-accent)" strokeWidth={4} strokeLinecap="round" />
      <path d="M15 13v22M24 13v26M33 13v17" stroke="var(--st-accent)" strokeWidth={3} strokeLinecap="round" opacity={0.62} />
      <circle cx={15} cy={25} r={3.6} fill="var(--st-fg)" />
      <circle cx={24} cy={21} r={3.6} fill="var(--st-fg)" />
      <circle cx={24} cy={33} r={3.6} fill="var(--st-accent)" />
      <circle cx={33} cy={23} r={3.6} fill="var(--st-fg)" />
    </svg>
  );
}
