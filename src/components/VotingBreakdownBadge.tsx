export interface VotingBreakdownBadgeProps {
  loves: number;
  oks: number;
  heat: number;
}

// The honest vote breakdown: current sentiment only — heat (past-round
// warmth) is surfaced as its own "+N past" segment, never as a fake like.
export function VotingBreakdownBadge({ loves, oks, heat }: VotingBreakdownBadgeProps) {
  if (loves === 0 && oks === 0 && heat === 0) return null;
  return (
    <span className="shrink-0 text-xs tabular-nums text-zinc-400">
      {loves > 0 ? (
        <span className="font-semibold text-violet-300">{loves}♥</span>
      ) : null}
      {loves > 0 && oks > 0 ? " · " : null}
      {oks > 0 ? <span>{oks} {oks === 1 ? "like" : "likes"}</span> : null}
      {(loves > 0 || oks > 0) && heat > 0 ? " · " : null}
      {heat > 0 ? <span className="text-zinc-500">+{heat} past</span> : null}
    </span>
  );
}
