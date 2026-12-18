import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Minus,
  Plus,
  Sparkles,
  Undo2,
} from "lucide-react";
import type { FileChangeKind, StatusEntry, WorktreeStatus } from "sylva-shared";
import { FileGlyph, splitPath } from "./FileGlyph";
import { api, ApiFailure } from "../lib/api";
import { playCue } from "../lib/audio";
import { confirm } from "../lib/confirm";
import { useInvalidate, useStatusQuery } from "../lib/queries";
import { useHasForest, useWords } from "../lib/theme";
import { useSylva, type DiffSelection } from "../state/store";
import { BranchName } from "./BranchName";
import { CreatePrButton } from "./CreatePrButton";
import { OpenFileButton } from "./OpenFileButton";
import { PullRequestCard } from "./PullRequestCard";

/** The one-letter badge every editor uses, so a list reads at a glance. */
const LETTER: Record<FileChangeKind, string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  untracked: "U",
};

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const COMMIT_KEY = isMac ? "⌘↵" : "Ctrl+↵";

/**
 * Move through every file row in the panel with the arrow keys, across groups
 * and worktrees alike — the list is one list to the eye, so it is one list to
 * the keyboard. Moving also opens the diff, the way the selection follows the
 * cursor in an editor's change list.
 */
function moveFocus(from: HTMLElement, step: 1 | -1) {
  const scope = from.closest(".git-scroll") ?? document;
  const rows = [...scope.querySelectorAll<HTMLElement>(".git-file-name")];
  const next = rows[rows.indexOf(from) + step];
  if (next) {
    next.focus();
    next.click();
  }
}

function FileGroup({
  title,
  tone,
  tip,
  entries,
  worktreeId,
  staged,
  selection,
  onSelect,
  onToggle,
  onToggleAll,
  toggleAllLabel,
  onDiscard,
  onDiscardAll,
  onError,
}: {
  title: string;
  tone: "staged" | "changed";
  tip: string;
  entries: StatusEntry[];
  worktreeId: string;
  /** Which side of the index these rows are, for the diff they open. */
  staged: boolean;
  selection: DiffSelection | null;
  onSelect: (selection: DiffSelection) => void;
  /** Stage or unstage one file — whichever this group's direction is. */
  onToggle: (path: string) => void;
  onToggleAll: () => void;
  toggleAllLabel: string;
  /** Throw one file's changes away. Confirmed by the caller. */
  onDiscard: (entry: StatusEntry) => void;
  onDiscardAll: () => void;
  onError: (message: string) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  if (entries.length === 0) return null;

  const rowKey = (e: KeyboardEvent<HTMLButtonElement>, entry: StatusEntry) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveFocus(e.currentTarget, e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === " ") {
      // Space stages or unstages, the same key every editor's change list uses.
      e.preventDefault();
      onToggle(entry.path);
    }
  };

  return (
    <section className={`git-group git-group-${tone}`}>
      <header className="git-group-head">
        <button
          className="git-group-toggle"
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed}
          data-tip={tip}
        >
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <span className="git-group-title">{title}</span>
        </button>
        <span className="git-group-gap" />
        <span className="git-group-acts">
          <button
            className="git-icon"
            onClick={onDiscardAll}
            aria-label={`Discard every change in ${title}`}
            data-tip="Throw away every change in this group — this cannot be undone"
          >
            <Undo2 size={13} />
          </button>
          <button
            className="git-icon"
            onClick={onToggleAll}
            aria-label={`${toggleAllLabel} every file in ${title}`}
            data-tip={`${toggleAllLabel} every file in this group`}
          >
            {staged ? <Minus size={13} /> : <Plus size={13} />}
          </button>
        </span>
        <span className="git-count" data-tip="Files in this group">
          {entries.length}
        </span>
      </header>

      {!collapsed && (
        <div className="git-group-files">
          {entries.map((entry) => {
            // A path alone can't identify a row once two worktrees are on screen.
            const on =
              selection?.worktreeId === worktreeId &&
              selection.path === entry.path &&
              selection.staged === staged &&
              !selection.commit;
            const { lead, tail } = splitPath(entry.path);
            const dir = lead.replace(/\/$/, "");
            return (
              <div key={entry.path} className={`git-file ${on ? "git-file-on" : ""}`}>
                <button
                  className="git-file-name"
                  onClick={() => onSelect({ worktreeId, path: entry.path, staged })}
                  onKeyDown={(e) => rowKey(e, entry)}
                  // The path itself, because the row may have had to cut it.
                  data-tip={`${entry.renamedFrom ? `${entry.renamedFrom} → ` : ""}${entry.path}`}
                >
                  <span className="git-file-glyph" aria-hidden>
                    <FileGlyph path={entry.path} />
                  </span>
                  {/* Name first, folder after and dimmed — the name is what you
                      scan for, the folder only tells two of them apart. */}
                  <span
                    className={`git-file-base ${entry.kind === "deleted" ? "git-file-gone" : ""}`}
                  >
                    {tail}
                  </span>
                  {dir && <span className="git-file-dir">{dir}</span>}
                </button>

                {/* Hidden until the row is hovered or focused, so a list you are
                    reading doesn't offer to delete on every line. */}
                <div className="git-file-acts">
                  <button
                    className="git-icon git-file-open"
                    onClick={() => useSylva.getState().openFile({ worktreeId, path: entry.path })}
                    aria-label={`Open ${entry.path} in the Files tab`}
                    data-tip="Open this file in the Files tab"
                  >
                    <FileCode2 size={12} />
                  </button>
                  <OpenFileButton
                    className="git-icon git-file-external"
                    worktreeId={worktreeId}
                    path={entry.path}
                    onError={onError}
                  />
                  <button
                    className="git-icon git-file-discard"
                    onClick={() => onDiscard(entry)}
                    aria-label={`Discard changes to ${entry.path}`}
                    data-tip={
                      entry.kind === "untracked"
                        ? "Delete this file — it was never committed, so there is nothing to restore it from"
                        : "Throw away the changes to this file and put it back as it was"
                    }
                  >
                    <Undo2 size={12} />
                  </button>
                  <button
                    className="git-icon"
                    onClick={() => onToggle(entry.path)}
                    aria-label={`${staged ? "Unstage" : "Stage"} ${entry.path}`}
                    data-tip={staged ? "Unstage (Space)" : "Stage (Space)"}
                  >
                    {staged ? <Minus size={12} /> : <Plus size={12} />}
                  </button>
                </div>

                <span
                  className={`git-letter chg-${entry.kind}`}
                  data-tip={`This file was ${entry.kind}`}
                >
                  {LETTER[entry.kind]}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

type CommitMode = "commit" | "push" | "all" | "all-push";

const COMMIT_MODES: { mode: CommitMode; label: string; tip: string }[] = [
  { mode: "commit", label: "Commit", tip: "Commit what is staged" },
  {
    mode: "push",
    label: "Commit & Push",
    tip: "Commit, then push to the remote",
  },
  { mode: "all", label: "Commit All", tip: "Stage every change, then commit" },
  {
    mode: "all-push",
    label: "Commit All & Push",
    tip: "Stage every change, commit, then push",
  },
];

/**
 * One worktree's git, whole: what has changed in it, its own commit, and
 * where its branch sits. Laid out the way an editor's source-control view is —
 * message first, then what is staged, then what isn't — so nothing you
 * commit with is ever below the fold. Rendered once for an ordinary worktree
 * and once per member for a shared dryad.
 */
export function GitSection({
  worktreeId,
  selection,
  onSelect,
  /** Labels and collapsing only earn their space when there's more than one. */
  shared,
  onFeedback,
}: {
  worktreeId: string;
  selection: DiffSelection | null;
  onSelect: (selection: DiffSelection) => void;
  shared: boolean;
  onFeedback: (message: string | null) => void;
}) {
  const words = useWords();
  const hasForest = useHasForest();
  const wsStatus = useSylva((s) => s.statuses[worktreeId]);
  const statusQuery = useStatusQuery(wsStatus ? null : worktreeId);
  const status: WorktreeStatus | undefined = wsStatus ?? statusQuery.data;
  const place = useSylva((s) => s.worktreeIndex[worktreeId]);
  const invalidate = useInvalidate();

  const [message, setMessage] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    onFeedback(null);
    try {
      await fn();
      if (done) onFeedback(done);
      invalidate.diffs();
      // Staging, committing, pulling and pushing all move the status, and the
      // counts that read it are all over the app. Ask for it rather than
      // waiting to be told.
      invalidate.statusNow(worktreeId);
    } catch (e) {
      if (e instanceof ApiFailure && e.message === "no-upstream") {
        const ok = await confirm({
          title: "This branch has no upstream",
          body: `${e.detail}. Push it with --set-upstream origin, so this branch tracks the remote from now on?`,
          confirmLabel: "Push and set upstream",
        });
        if (ok) {
          await run(() => api.push(worktreeId, true), "Pushed with upstream set.");
          return;
        }
        onFeedback("Not pushed — the branch still has no upstream.");
      } else {
        onFeedback(e instanceof ApiFailure ? (e.detail ?? e.message) : String(e));
      }
    } finally {
      setBusy(false);
    }
  };

  /**
   * Discarding, with the question asked first. The wording says which of the
   * two kinds of loss this is: a tracked file goes back to its last committed
   * state, an untracked one is deleted outright.
   */
  const discardFiles = async (entries: StatusEntry[]) => {
    if (entries.length === 0) return;
    const untracked = entries.filter((e) => e.kind === "untracked").length;
    const kind = untracked === 0 ? "tracked" : untracked === entries.length ? "untracked" : "mixed";
    const many = entries.length > 1;
    const what = many ? `${entries.length} files` : (entries[0]?.path ?? "this file");
    const ok = await confirm({
      title: many ? `Discard ${entries.length} files?` : "Discard this change?",
      body:
        kind === "untracked"
          ? `${many ? "They were" : `${what} was`} never committed, so ${
              many ? "they are" : "it is"
            } deleted outright — there is nothing in git to restore ${many ? "them" : "it"} from.`
          : kind === "mixed"
            ? "Tracked files go back to their last committed state; files git was never following are deleted outright. Neither can be undone."
            : `${what} goes back to its last committed state. Anything changed since is gone, and no part of git remembers it.`,
      confirmLabel: many ? "Discard them" : "Discard it",
      tone: "danger",
    });
    if (!ok) return;
    await run(
      () =>
        api.discard(
          worktreeId,
          entries.map((e) => e.path),
        ),
      "Discarded.",
    );
  };

  const draftMessage = async () => {
    setDrafting(true);
    onFeedback(null);
    try {
      const { message: drafted } = await api.commitMessage(worktreeId);
      setMessage(drafted);
    } catch (e) {
      onFeedback(e instanceof ApiFailure ? (e.detail ?? e.message) : "Couldn't draft a message");
    } finally {
      setDrafting(false);
    }
  };

  if (!status) {
    return (
      <div className="git-loading">
        {hasForest ? "Reading the tree rings…" : "Reading git status…"}
      </div>
    );
  }

  // Untracked files are changes like any other; the U on the row says the rest.
  const changes = [...status.unstaged, ...status.untracked].sort((a, b) =>
    a.path.localeCompare(b.path),
  );
  const changed = status.staged.length + changes.length;
  // A worktree with nothing happening in it shouldn't push the one that is
  // moving off the bottom of the screen.
  const open = openOverride ?? (!shared || changed > 0);

  /**
   * Commit, the way an editor does it. With nothing staged, it offers to
   * commit everything rather than refusing — "stage, then commit" is two
   * clicks for what is nearly always meant as one.
   */
  const commit = async (mode: CommitMode) => {
    setMenu(false);
    if (!message.trim()) {
      onFeedback("Write a commit message first.");
      return;
    }
    let stageAll = mode === "all" || mode === "all-push";
    if (!stageAll && status.staged.length === 0) {
      const ok = await confirm({
        title: "Nothing is staged",
        body: "Stage every change and commit them all?",
        confirmLabel: "Stage all and commit",
      });
      if (!ok) return;
      stageAll = true;
    }
    const push = mode === "push" || mode === "all-push";
    await run(
      async () => {
        if (stageAll) await api.stage(worktreeId, "all");
        await api.commit(worktreeId, message);
        setMessage("");
        playCue("commit");
        if (push) await api.push(worktreeId, false);
      },
      push ? "Committed and pushed." : "Committed.",
    );
  };

  return (
    <section className={`git-section ${shared ? "git-section-shared" : ""}`}>
      {shared && (
        <header className="git-section-head">
          <button
            className="git-section-toggle"
            onClick={() => setOpenOverride(!open)}
            aria-expanded={open}
            data-tip={open ? "Collapse this worktree" : "Expand this worktree"}
          >
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span className="git-section-repo">{place?.repoName ?? "worktree"}</span>
            {status.branch ? (
              <BranchName branch={status.branch} className="git-section-branch" />
            ) : (
              <code className="git-section-branch">detached</code>
            )}
          </button>

          <span
            className={`git-section-count ${changed ? "git-section-count-on" : ""}`}
            data-tip="Files changed in this worktree"
          >
            {changed === 0 ? "clean" : changed}
          </span>
        </header>
      )}

      {open && (
        <>
          {/* ── Where the branch sits, in one line ─────────────────────────
              The counts sit on the buttons themselves: "Push 3" answers "is
              there anything to push" without a second glance. */}
          <div className="git-remote">
            <span
              className={`git-upstream ${status.upstream ? "" : "git-upstream-none"}`}
              data-tip={
                status.upstream
                  ? `This branch tracks ${status.upstream}`
                  : "This branch tracks nothing yet — pushing will offer to set an upstream"
              }
            >
              {status.upstream ?? "no upstream"}
            </span>
            {status.base && (
              <span
                className="git-divergence"
                data-tip={`Commits ahead ↑ and behind ↓ ${status.base.branch}`}
              >
                <span className="div-base">{status.base.branch}</span>
                <span className={status.base.ahead ? "div-ahead" : "div-zero"}>
                  ↑{status.base.ahead}
                </span>
                <span className={status.base.behind ? "div-behind" : "div-zero"}>
                  ↓{status.base.behind}
                </span>
              </span>
            )}
            <div className="git-ops">
              <button
                className="git-op"
                disabled={busy}
                onClick={() => void run(() => api.pull(worktreeId), "Pulled.")}
                aria-label="Pull"
                data-tip={
                  status.behind
                    ? `Pull ${status.behind} commit${status.behind === 1 ? "" : "s"} from the remote`
                    : "Pull from the remote"
                }
              >
                <ArrowDown size={13} />
                {status.behind > 0 && <span className="git-op-num">{status.behind}</span>}
              </button>
              <button
                className="git-op"
                disabled={busy}
                onClick={() => void run(() => api.push(worktreeId, false), "Pushed.")}
                aria-label="Push"
                data-tip={
                  status.ahead
                    ? `Push ${status.ahead} commit${status.ahead === 1 ? "" : "s"} to the remote`
                    : "Push to the remote"
                }
              >
                <ArrowUp size={13} />
                {status.ahead > 0 && <span className="git-op-num">{status.ahead}</span>}
              </button>
              <CreatePrButton className="git-op" worktreeId={worktreeId} branch={status.branch} />
            </div>
          </div>

          {/* ── The message, first ─────────────────────────────────────────
              Where an editor puts it: above the changes, so it never scrolls
              away from you however long the list is. */}
          <form
            className="commit-form"
            onSubmit={(e) => {
              e.preventDefault();
              void commit("commit");
            }}
          >
            <textarea
              rows={2}
              placeholder={
                shared
                  ? `Message for ${status.branch ?? "this worktree"} (${COMMIT_KEY} to commit)`
                  : `Message (${COMMIT_KEY} to commit)`
              }
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void commit("commit");
                }
              }}
              data-tip="Describe what this commit changes"
            />
            <div className="commit-actions">
              <div className="commit-split" ref={menuRef}>
                <button
                  className="btn-primary commit-go"
                  type="submit"
                  disabled={busy || drafting || changed === 0}
                  data-tip={
                    status.staged.length > 0
                      ? `Commit ${status.staged.length} staged file${status.staged.length === 1 ? "" : "s"}`
                      : "Nothing staged — this will offer to commit every change"
                  }
                >
                  <Check size={14} />
                  Commit
                </button>
                <button
                  className="btn-primary commit-more"
                  type="button"
                  disabled={busy || drafting || changed === 0}
                  onClick={() => setMenu(!menu)}
                  aria-haspopup="menu"
                  aria-expanded={menu}
                  aria-label="More ways to commit"
                  data-tip="Commit & Push, Commit All"
                >
                  <ChevronDown size={14} />
                </button>
                {menu && (
                  <div className="wt-launch-menu commit-menu" role="menu">
                    {COMMIT_MODES.map(({ mode, label, tip }) => (
                      <button
                        key={mode}
                        type="button"
                        role="menuitem"
                        className="wt-launch-item"
                        onClick={() => void commit(mode)}
                        data-tip={tip}
                      >
                        <span className="wt-launch-item-label">{label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                className="commit-draft"
                type="button"
                disabled={busy || drafting || status.staged.length === 0}
                onClick={() => void draftMessage()}
                aria-label="Draft a message"
                data-tip={
                  status.staged.length === 0
                    ? "Stage something first — the draft is written from the staged diff"
                    : `Have ${words.agent === "dryad" ? "a dryad" : "an agent"} read the staged diff and write the message`
                }
              >
                <Sparkles size={13} />
                {drafting && "Reading…"}
              </button>
            </div>
          </form>

          {changed === 0 ? (
            <p className="git-clean" data-tip="Nothing has changed since the last commit">
              {hasForest ? "Clean canopy — nothing to commit." : "Nothing to commit."}
            </p>
          ) : (
            <>
              <FileGroup
                title="Staged Changes"
                tone="staged"
                tip="Changes that will go into the next commit"
                entries={status.staged}
                worktreeId={worktreeId}
                staged
                selection={selection}
                onSelect={onSelect}
                onToggle={(p) => void run(() => api.unstage(worktreeId, [p]))}
                onToggleAll={() => void run(() => api.unstage(worktreeId, "all"))}
                toggleAllLabel="Unstage"
                onDiscard={(e) => void discardFiles([e])}
                onDiscardAll={() => void discardFiles(status.staged)}
                onError={onFeedback}
              />
              <FileGroup
                title="Changes"
                tone="changed"
                tip="Edits not staged yet, new files included"
                entries={changes}
                worktreeId={worktreeId}
                staged={false}
                selection={selection}
                onSelect={onSelect}
                onToggle={(p) => void run(() => api.stage(worktreeId, [p]))}
                onToggleAll={() => void run(() => api.stage(worktreeId, "all"))}
                toggleAllLabel="Stage"
                onDiscard={(e) => void discardFiles([e])}
                onDiscardAll={() => void discardFiles(changes)}
                onError={onFeedback}
              />
            </>
          )}

          {/* Below the changes now: it is a thing you check, not a thing you
              work in, and it used to push the file list half a screen down. */}
          <PullRequestCard worktreeId={worktreeId} />
        </>
      )}
    </section>
  );
}
