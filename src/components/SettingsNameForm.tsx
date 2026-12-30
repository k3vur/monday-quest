import { useState } from "react";
import { motion } from "motion/react";
import { JUICE } from "./juice/timing";
import type { FormEvent } from "react";
import { useRouter } from "@tanstack/react-router";
import { updateMyName } from "../server/auth/fns";

export interface SettingsNameFormProps {
  currentName: string;
}

export function SettingsNameForm({ currentName }: SettingsNameFormProps) {
  const router = useRouter();
  const [name, setName] = useState(currentName);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    setSaved(false);
    try {
      await updateMyName({ data: { name } });
      await router.invalidate();
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update your name.");
    } finally {
      setPending(false);
    }
  }

  const trimmed = name.trim();
  const canSave = !pending && trimmed.length > 0 && trimmed !== currentName;

  return (
    <form onSubmit={handleSubmit} className="mt-3 space-y-3">
      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-zinc-400">Display name</span>
        <input
          type="text"
          name="name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setSaved(false);
          }}
          maxLength={40}
          required
          autoComplete="name"
          className="w-full rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500 focus:outline-none"
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <motion.button whileTap={{ scale: JUICE.pressScale }}
          type="submit"
          disabled={!canSave}
          className="rounded-lg bg-violet-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Saving..." : "Save name"}
        </motion.button>
        {saved ? <p className="text-xs text-violet-200">Name updated.</p> : null}
      </div>
      {error ? (
        <p role="alert" className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      ) : null}
    </form>
  );
}
