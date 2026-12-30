export interface ConfirmThenCelebrateArgs {
  mutate: () => Promise<void>;
  onConfirmed: () => void;
  refresh: () => Promise<void>;
  settleMs: number;
}

/**
 * Sequences an action's feedback: run the mutation, celebrate only after
 * the server confirms, wait settleMs so the celebration is visible, then
 * refresh the route data. A rejected mutation propagates before any
 * celebration fires — a rejected vote never gets a heart burst.
 */
export async function confirmThenCelebrate(
  args: ConfirmThenCelebrateArgs,
): Promise<void> {
  await args.mutate();
  args.onConfirmed();
  await new Promise((resolve) => setTimeout(resolve, args.settleMs));
  await args.refresh();
}
