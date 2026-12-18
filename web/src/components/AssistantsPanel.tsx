import { useEffect, useState } from "react";
import { Check, Pencil, Plus, X } from "lucide-react";
import type { Assistant } from "sylva-shared";
import { api, ApiFailure } from "../lib/api";
import { confirm } from "../lib/confirm";
import { useInvalidate, useWorktreeAssistants } from "../lib/queries";
import { useWords } from "../lib/theme";
import { Sprite } from "../sprites/Sprite";
import { spriteStateFor, useSylva } from "../state/store";
import { AgentPanel } from "./AgentPanel";
import { NewAssistantDialog } from "./dialogs/NewAssistantDialog";

/**
 * One assistant in the picker: what it's called, and how it's getting on.
 *
 * The creature is doing the work here. A row of names tells you which
 * conversations exist; a row of faces tells you which of them is working, which
 * is stuck waiting on a permission, and which has just finished — without you
 * having to open any of them.
 */
function AssistantChip({
  assistant,
  active,
  onPick,
}: {
  assistant: Assistant;
  active: boolean;
  onPick: () => void;
}) {
  const state = useSylva((s) => spriteStateFor(s, assistant.id));
  const unseen = useSylva((s) => s.unseenActivity[assistant.id] ?? false);

  return (
    <button
      type="button"
      className={`assistant-chip ${active ? "assistant-chip-on" : ""}`}
      onClick={onPick}
      aria-pressed={active}
      data-tip={active ? "You're reading this one" : `Open ${assistant.name}'s conversation`}
    >
      <Sprite kind="assistant" state={state} scale={1} title={assistant.name} />
      <span className="assistant-chip-name">{assistant.name}</span>
      {unseen && !active && (
        <span className="unseen-dot" data-tip="New activity you haven't looked at" />
      )}
    </button>
  );
}

/** The name, turned into a field, without leaving the row it sits in. */
function RenameField({
  assistant,
  onDone,
}: {
  assistant: Assistant;
  onDone: () => void;
}) {
  const invalidate = useInvalidate();
  const [name, setName] = useState(assistant.name);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const next = name.trim();
    if (!next || next === assistant.name) {
      onDone();
      return;
    }
    try {
      await api.renameAssistant(assistant.id, next);
      invalidate.assistants();
      onDone();
    } catch (e) {
      setError(e instanceof ApiFailure ? (e.detail ?? e.message) : "That name wouldn't take");
    }
  };

  return (
    <form
      className="assistant-rename"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input
        autoFocus
        className="mono-input"
        maxLength={60}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onDone();
        }}
        aria-label={`Rename ${assistant.name}`}
        data-tip={error ?? "Enter to save, Escape to leave it alone"}
      />
      <button type="submit" className="ghost" aria-label="Save the name" data-tip="Save the name">
        <Check size={13} />
      </button>
    </form>
  );
}

/**
 * Every extra agent in one worktree, and the conversation of whichever you're
 * reading.
 *
 * A worktree has one agent because a worktree is one job. It turns out a job
 * has more than one conversation in it — the one doing the work, and the one
 * you ask "why is this test flaky" without derailing the first. Those are the
 * assistants, and they live here rather than in the sidebar's own pane because
 * they are part of *this worktree*: same directory, same files, same git.
 */
export function AssistantsPanel({
  worktreeId,
  branch,
}: {
  worktreeId: string;
  branch?: string | null;
}) {
  const words = useWords();
  const invalidate = useInvalidate();
  const assistants = useWorktreeAssistants(worktreeId);
  const list = assistants.data ?? [];
  const activeId = useSylva((s) => s.activeAssistant[worktreeId]);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  const active = list.find((a) => a.id === activeId) ?? list[0] ?? null;

  // Whatever is on screen is what the store should think is open — so that
  // coming back later, or the sidebar lighting a row, agrees with the pane.
  // Covers the first visit, and an assistant that has since been removed.
  useEffect(() => {
    if (active && active.id !== activeId) {
      useSylva.getState().setActiveAssistant(worktreeId, active.id);
    }
  }, [active?.id, activeId, worktreeId]);

  /*
   * The conversation on disk, for whichever one you are reading.
   *
   * The pane fetches this for its own target and knows nothing about these, so
   * without it an assistant you picked after a reload would show an empty
   * transcript until it next said something — which reads as "this one has
   * forgotten everything", and it hasn't.
   */
  const openId = active?.id ?? null;
  useEffect(() => {
    if (!openId) return;
    void api
      .transcript(openId)
      .then((events) => useSylva.getState().setTranscript(openId, events))
      .catch(() => {});
    void api
      .session(openId)
      .then(({ session, pendingPermissions }) => {
        useSylva.getState().setSession(openId, session);
        useSylva.getState().setPermissions(openId, pendingPermissions);
      })
      .catch(() => {});
  }, [openId]);

  const remove = (assistant: Assistant) => {
    void confirm({
      title: `Remove ${assistant.name}?`,
      body: `The conversation goes with it — transcript, cost and all. The worktree, its files and its own ${words.agent} are untouched.`,
      confirmLabel: "Remove it",
      tone: "danger",
    }).then((ok) => {
      if (!ok) return;
      void api
        .removeAssistant(assistant.id)
        .then(() => {
          useSylva.getState().forgetSession(assistant.id);
          invalidate.assistants();
        })
        .catch(() => {});
    });
  };

  return (
    <div className="assistants-panel">
      <div className="assistant-bar">
        <div className="assistant-picker" role="group" aria-label={`${words.assistants} here`}>
          {list.map((a) =>
            renaming === a.id ? (
              <RenameField key={a.id} assistant={a} onDone={() => setRenaming(null)} />
            ) : (
              <AssistantChip
                key={a.id}
                assistant={a}
                active={active?.id === a.id}
                onPick={() => useSylva.getState().setActiveAssistant(worktreeId, a.id)}
              />
            ),
          )}
          <button
            type="button"
            className="assistant-add"
            onClick={() => setCreating(true)}
            data-tip={`Another ${words.agent} in this worktree, with a conversation of its own`}
          >
            <Plus size={13} />
            New
          </button>
        </div>

        {/* The two things you can do to the one you're reading. Only to that
            one: a remove button on every chip is a row of ways to delete the
            wrong conversation. */}
        {active && renaming === null && (
          <div className="assistant-actions">
            <button
              className="ghost"
              onClick={() => setRenaming(active.id)}
              aria-label={`Rename ${active.name}`}
              data-tip="Rename this one"
            >
              <Pencil size={13} />
            </button>
            <button
              className="ghost"
              onClick={() => remove(active)}
              aria-label={`Remove ${active.name}`}
              data-tip="Remove this one, and its conversation with it"
            >
              <X size={13} />
            </button>
          </div>
        )}
      </div>

      {active ? (
        /* Keyed by the assistant, so switching between two of them rebuilds
           the transcript rather than showing one conversation's scroll
           position over another's messages. */
        <AgentPanel key={active.id} worktreeId={active.id} reaches={[worktreeId]} />
      ) : (
        <div className="assistants-empty">
          <Sprite kind="assistant" state="idle" scale={3} />
          <p>
            No {words.assistants} in <code>{branch ?? "this worktree"}</code> yet.
          </p>
          <p className="assistants-empty-hint">
            An {words.assistant} is a second {words.agent} in this same worktree — same files, same
            tools, its own conversation. Useful for the question you don't want to interrupt the
            first one with.
          </p>
          <button className="btn-primary" onClick={() => setCreating(true)}>
            Create one
          </button>
        </div>
      )}

      <NewAssistantDialog
        worktreeId={worktreeId}
        branch={branch ?? null}
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(assistant) => useSylva.getState().setActiveAssistant(worktreeId, assistant.id)}
      />
    </div>
  );
}
