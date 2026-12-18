import { useEffect, useState } from "react";
import type { Assistant } from "sylva-shared";
import { api, ApiFailure } from "../../lib/api";
import { useInvalidate } from "../../lib/queries";
import { useWords } from "../../lib/theme";
import { Sprite } from "../../sprites/Sprite";
import { Dialog } from "../Dialog";

/**
 * Name a second agent for a worktree that already has one.
 *
 * A name rather than "Assistant 2", because the name is the whole interface to
 * a set of them: two rows under a worktree are only telling you something if
 * one says `reviewer` and the other says `flaky-test`. It is asked for up
 * front, and it is the only thing asked for — everything else about an
 * assistant is already decided by the worktree it is being made in.
 */
export function NewAssistantDialog({
  worktreeId,
  branch,
  open,
  onClose,
  onCreated,
}: {
  worktreeId: string;
  /** The worktree's branch, named in the hint so there is no doubt where it lands. */
  branch?: string | null;
  open: boolean;
  onClose: () => void;
  onCreated?: (assistant: Assistant) => void;
}) {
  const words = useWords();
  const invalidate = useInvalidate();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A dialog reopened after a failure should not still be showing the last
  // complaint, or the name that caused it.
  useEffect(() => {
    if (open) {
      setName("");
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const assistant = await api.createAssistant(worktreeId, name.trim());
      invalidate.assistants();
      onCreated?.(assistant);
      onClose();
    } catch (e) {
      setError(e instanceof ApiFailure ? (e.detail ?? e.message) : "Couldn't create the assistant");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={`New ${words.assistant}`} open={open} onClose={onClose}>
      <div className="dialog-hint assistant-hint">
        <Sprite kind="assistant" state="idle" scale={1} />
        <p>
          A second {words.agent} in <code>{branch ?? "this worktree"}</code> — same files, same
          tools, its own conversation. Ask it the things you don't want to interrupt the first one
          with.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          Name
          <input
            autoFocus
            className="mono-input"
            placeholder="reviewer"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-tip="What this one is for. It's how you'll tell it from the others."
          />
        </label>

        {error && (
          <div className="form-error" data-tip="The assistant wasn't created">
            {error}
          </div>
        )}

        <div className="dialog-actions">
          <button
            type="button"
            className="btn-quiet"
            onClick={onClose}
            data-tip="Close without making one"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={busy || !name.trim()}
            data-tip={name.trim() ? "Make it and open its conversation" : "Give it a name first"}
          >
            {busy ? "Making…" : `Create ${words.assistant}`}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
