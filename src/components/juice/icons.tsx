export interface IconProps {
  className?: string;
}

const base = {
  width: 16,
  height: 16,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
  focusable: false,
} as const;

export function IconDashboard({ className }: IconProps) {
  return (
    <svg {...base} className={className}>
      <path d="M2 7.5 8 2l6 5.5" />
      <path d="M4 7v6.5h8V7" />
    </svg>
  );
}

export function IconVote({ className }: IconProps) {
  return (
    <svg {...base} className={className}>
      <rect x="2" y="2" width="12" height="12" rx="2" />
      <path d="m5 8 2 2 4-4" />
    </svg>
  );
}

export function IconLog({ className }: IconProps) {
  return (
    <svg {...base} className={className}>
      <path d="M3 4h10M3 8h10M3 12h6" />
    </svg>
  );
}

export function IconSettings({ className }: IconProps) {
  return (
    <svg {...base} className={className}>
      <circle cx="8" cy="8" r="2.5" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4" />
    </svg>
  );
}
