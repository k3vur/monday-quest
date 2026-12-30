import { useState } from "react";
import { motion } from "motion/react";
import { JUICE } from "./juice/timing";
import { useNavigate } from "@tanstack/react-router";
import { logout } from "../server/auth/fns";

export function SettingsLogoutButton() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await logout();
      await navigate({ to: "/join" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log out.");
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <motion.button whileTap={{ scale: JUICE.pressScale }}
        type="button"
        onClick={signOut}
        disabled={pending}
        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm font-semibold text-zinc-200 transition-colors hover:border-red-800 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? "Logging out..." : "Log out"}
      </motion.button>
      {error ? (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
