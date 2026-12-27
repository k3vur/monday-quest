import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { pickNow } from "../server/voting/fns";

export function NextPickNowButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handlePickNow() {
    if (pending) return;
    const confirmed = window.confirm(
      "Close voting now? Everyone's points freeze and the standings become final.",
    );
    if (!confirmed) return;
    setPending(true);
    setError(null);
    try {
      await pickNow({ data: {} });
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not close the vote.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={handlePickNow}
        disabled={pending}
        className="rounded-lg border border-red-800 bg-red-950/50 px-3 py-1.5 text-xs font-semibold text-red-300 transition-colors hover:bg-red-900/60 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? "Closing..." : "Pick now"}
      </button>
      {error ? (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
