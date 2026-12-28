import { useEffect, useRef, useState } from "react";
import { copyImageToClipboard } from "../lib/clipboardImage";

export interface GamesCopyCoverButtonProps {
  coverUrl: string;
}

export function GamesCopyCoverButton({ coverUrl }: GamesCopyCoverButtonProps) {
  const [state, setState] = useState<"idle" | "copying" | "copied">("idle");
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  async function handleCopy() {
    if (state === "copying") return;
    setError(null);
    setState("copying");
    try {
      await copyImageToClipboard(coverUrl);
      setState("copied");
      timerRef.current = setTimeout(() => setState("idle"), 2000);
    } catch (err) {
      setState("idle");
      setError(err instanceof Error ? err.message : "Could not copy the cover image.");
    }
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={handleCopy}
        disabled={state === "copying"}
        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {state === "copying"
          ? "Copying..."
          : state === "copied"
            ? "Copied!"
            : "Copy cover image"}
      </button>
      {error ? (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
