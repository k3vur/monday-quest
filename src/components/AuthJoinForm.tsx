import { useState } from "react";
import { motion } from "motion/react";
import { JUICE } from "./juice/timing";
import type { FormEvent } from "react";
import { joinWithInvite } from "../server/auth/fns";
import { clientErrorMessage } from "../lib/errors";

export function AuthJoinForm({ token, reservedName }: { token: string; reservedName?: string | null }) {
  const [name, setName] = useState(reservedName ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const result = await joinWithInvite({ data: { token, name } });
      window.location.assign(result.redirect);
    } catch (err) {
      setError(clientErrorMessage(err, "Could not join. Please try again."));
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-zinc-300">
          {reservedName ? "Your name" : "Pick your name"}
        </span>
        <input
          type="text"
          name="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={40}
          required
          autoFocus
          autoComplete="name"
          readOnly={Boolean(reservedName)}
          placeholder="How the group knows you"
          className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500 focus:outline-none read-only:text-zinc-400"
        />
      </label>
      {error ? (
        <p role="alert" className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      ) : null}
      <motion.button whileTap={{ scale: JUICE.pressScale }}
        type="submit"
        disabled={pending || name.trim().length === 0}
        className="w-full rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending
          ? reservedName
            ? "Signing in..."
            : "Joining..."
          : reservedName
            ? "Sign back in"
            : "Join"}
      </motion.button>
    </form>
  );
}
