import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import type { GameDetail } from "../lib/types";
import { addPitch, deletePitch, editPitch } from "../server/games/fns";

export interface GamesPitchSectionProps {
  game: GameDetail;
  me: { id: string; isAdmin: boolean };
}

const TEXTAREA_CLASS =
  "w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-base text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500 focus:outline-none";

export function GamesPitchSection({ game, me }: GamesPitchSectionProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");

  const myPitch = game.pitches.find((pitch) => pitch.mine);

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    if (pending) return false;
    setPending(true);
    setError(null);
    try {
      await action();
      // router.invalidate() alone re-runs loaders whose static queries return
      // cached data — invalidate the detail query so the list refreshes live.
      await queryClient.invalidateQueries({ queryKey: ["games", game.id] });
      await router.invalidate();
      return true;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save your pitch.",
      );
      return false;
    } finally {
      setPending(false);
    }
  }

  async function submitAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (text.length === 0) {
      setError("Pitch is required.");
      return;
    }
    const ok = await run(() => addPitch({ data: { gameId: game.id, text } }));
    if (ok) setDraft("");
  }

  function startEdit(pitchId: string, text: string) {
    setEditingId(pitchId);
    setEditDraft(text);
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>, pitchId: string) {
    event.preventDefault();
    const text = editDraft.trim();
    if (text.length === 0) {
      setError("Pitch is required.");
      return;
    }
    const ok = await run(() => editPitch({ data: { id: pitchId, text } }));
    if (ok) {
      setEditingId(null);
      setEditDraft("");
    }
  }

  function remove(pitchId: string) {
    if (!window.confirm("Delete this pitch?")) return;
    void run(() => deletePitch({ data: { id: pitchId } }));
  }

  return (
    <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
      <h2 className="text-sm font-semibold text-zinc-200">Pitches</h2>

      {game.pitch ? (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
            Suggester&apos;s pitch — {game.createdBy}
          </p>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">
            {game.pitch}
          </p>
        </div>
      ) : null}

      {game.pitches.length > 0 ? (
        <ul className="space-y-3">
          {game.pitches.map((pitch) => (
            <li key={pitch.id} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-400">
                  {pitch.authorName}
                </span>
                {pitch.mine || me.isAdmin ? (
                  <div className="flex items-center gap-2">
                    {pitch.mine ? (
                      <button
                        type="button"
                        onClick={() => startEdit(pitch.id, pitch.text)}
                        disabled={pending}
                        className="text-xs font-semibold text-violet-300 transition-colors hover:text-violet-200 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Edit
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => remove(pitch.id)}
                      disabled={pending}
                      className="text-xs font-semibold text-red-400 transition-colors hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Delete
                    </button>
                  </div>
                ) : null}
              </div>
              {editingId === pitch.id ? (
                <form onSubmit={(event) => submitEdit(event, pitch.id)} className="space-y-2">
                  <textarea
                    value={editDraft}
                    onChange={(event) => setEditDraft(event.target.value)}
                    rows={4}
                    maxLength={5000}
                    className={`${TEXTAREA_CLASS} resize-y`}
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={pending}
                      className="rounded-lg bg-violet-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {pending ? "Saving..." : "Save"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(null);
                        setEditDraft("");
                      }}
                      disabled={pending}
                      className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">
                  {pitch.text}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {!myPitch ? (
        <form onSubmit={submitAdd} className="space-y-2">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-zinc-300">Add your pitch</span>
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={4}
              maxLength={5000}
              placeholder="Why should the group play this?"
              className={`${TEXTAREA_CLASS} resize-y`}
            />
          </label>
          <button
            type="submit"
            disabled={pending || draft.trim().length === 0}
            className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pending ? "Saving..." : "Add pitch"}
          </button>
        </form>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
