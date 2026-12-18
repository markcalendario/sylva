import { access, mkdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  ASSISTANT_PREFIX,
  MAX_ASSISTANTS_PER_WORKTREE,
  type Assistant,
  type CreatedWorktree,
  type Repo,
  type Worktree,
  type WorktreePull,
} from "sylva-shared";
import { badRequest, conflict, HttpError, notFound } from "../lib/errors.js";
import { freshId, now, pathId } from "../lib/id.js";
import { parseWorktreeList } from "../lib/parse.js";
import { copyEnvFiles } from "./envFiles.js";
import type { GitService } from "./git.js";
import type { Store } from "./store.js";

export interface ResolvedWorktree {
  repo: Repo;
  worktree: Worktree;
}

/** An assistant and the worktree it lives in, which is where it runs. */
export interface ResolvedAssistant {
  assistant: Assistant;
  repo: Repo;
  worktree: Worktree;
}

/** Repo registry + worktree operations + focus state. */
export class Workspace {
  private focusedWorktreeId: string | null = null;
  private paneWorktreeIds = new Set<string>();
  /** Worktree id → the repo it was last found in. See `tryResolveWorktree`. */
  private worktreeRepo = new Map<string, string>();
  onFocusChange: (worktreeId: string | null) => void = () => {};
  onOpenChange: (entries: { worktreeId: string; path: string }[]) => void = () => {};

  constructor(
    private store: Store,
    private git: GitService,
  ) {}

  // ---------- repos ----------

  async listRepos(): Promise<Repo[]> {
    const repos: Repo[] = [];
    for (const r of this.store.repos) {
      let available = true;
      try {
        await access(r.path);
      } catch {
        available = false;
      }
      repos.push({ ...r, available });
    }
    return repos;
  }

  async registerRepo(rawPath: string): Promise<Repo> {
    if (!isAbsolute(rawPath)) throw badRequest("Path must be absolute");
    const path = resolve(rawPath);

    let st;
    try {
      st = await stat(path);
    } catch {
      throw badRequest(`Path does not exist: ${path}`);
    }
    if (!st.isDirectory()) throw badRequest(`Not a directory: ${path}`);

    try {
      await this.git.run(path, ["rev-parse", "--git-dir"]);
    } catch {
      throw badRequest(`Not a git repository: ${path}`);
    }

    const id = pathId(path);
    const existing = this.store.repos.find((r) => r.id === id || r.path === path);
    if (existing) throw conflict(`Repository already registered as "${existing.name}"`, existing.id);

    const repo = { id, name: basename(path), path };
    await this.store.addRepo(repo);
    return { ...repo, available: true };
  }

  /**
   * Start a repository rather than adopt one. `git init` alone leaves HEAD
   * unborn, and `git worktree add` refuses to work against an unborn HEAD — so
   * a repository created here would be registered, visible, and unable to do
   * the one thing Sylva is for. The initial commit is what makes it usable.
   */
  async createRepo(parentPath: string, rawName: string): Promise<Repo> {
    if (!isAbsolute(parentPath)) throw badRequest("Path must be absolute");
    const name = rawName.trim();
    if (!name) throw badRequest("Repository name is required");
    if (name.startsWith("-")) throw badRequest("Repository name cannot start with a dash");
    if (name === "." || name === ".." || /[/\\]/.test(name)) {
      throw badRequest("Repository name cannot contain a path separator");
    }

    const parent = resolve(parentPath);
    try {
      const info = await stat(parent);
      if (!info.isDirectory()) throw badRequest(`Not a directory: ${parent}`);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw badRequest(`Path does not exist: ${parent}`);
    }

    const path = join(parent, name);
    try {
      await access(path);
      throw conflict(`${path} already exists`);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      // ENOENT is the good case: nothing is in the way.
    }

    let created = false;
    try {
      await mkdir(path);
      created = true;
      await this.git.runExclusive(path, ["init", "-b", "main"]);
      await writeFile(
        join(path, "README.md"),
        `# ${name}\n\nStarted with Sylva.\n`,
        "utf8",
      );
      await this.git.runExclusive(path, ["add", "README.md"]);
      try {
        await this.git.runExclusive(path, ["commit", "-m", "Initial commit"]);
      } catch (err) {
        // git's own words here are a wall of configuration advice ending in a
        // fatal; say the one thing that fixes it.
        const message = err instanceof Error ? err.message : String(err);
        if (/user\.email|user\.name|author identity/i.test(message)) {
          throw badRequest(
            "git doesn't know who you are yet",
            'Set your identity first: git config --global user.name "Your Name" and git config --global user.email "you@example.com".',
          );
        }
        throw err;
      }
      return await this.registerRepo(path);
    } catch (err) {
      // Half a repository is worse than none: leave the disk as we found it.
      if (created) await rm(path, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  }

  async removeRepo(repoId: string): Promise<void> {
    this.requireRepo(repoId);
    if (this.focusedWorktreeId) {
      const focused = await this.tryResolveWorktree(this.focusedWorktreeId);
      if (focused?.repo.id === repoId) this.setFocus(null);
    }
    await this.store.removeRepo(repoId);
  }

  requireRepo(repoId: string): Omit<Repo, "available"> {
    const repo = this.store.repos.find((r) => r.id === repoId);
    if (!repo) throw notFound("repository");
    return repo;
  }

  // ---------- worktrees ----------

  async listWorktrees(repoId: string): Promise<Worktree[]> {
    const repo = this.requireRepo(repoId);
    const { stdout } = await this.git.run(repo.path, ["worktree", "list", "--porcelain"]);
    return parseWorktreeList(stdout, repoId);
  }

  /** The remote-tracking branch a ref follows, or null when it follows none. */
  private async upstreamOf(repoPath: string, ref: string): Promise<string | null> {
    try {
      const { stdout } = await this.git.run(repoPath, [
        "rev-parse",
        "--abbrev-ref",
        "--symbolic-full-name",
        `${ref}@{upstream}`,
      ]);
      const name = stdout.trim();
      return name || null;
    } catch {
      // No upstream, or no such ref. Either way there is nothing to freshen.
      return null;
    }
  }

  /**
   * The remote-tracking ref for a branch that has no local copy, e.g.
   * `origin/feature/x`. Null when the branch exists locally or on no remote.
   * `origin` is preferred when several remotes carry the same name.
   */
  private async remoteOnlyRef(repoPath: string, branch: string): Promise<string | null> {
    const local = await this.git
      .run(repoPath, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])
      .then(
        () => true,
        () => false,
      );
    if (local) return null;

    const { stdout } = await this.git
      .run(repoPath, ["remote"])
      .catch(() => ({ stdout: "" }));
    const remotes = stdout.split("\n").map((r) => r.trim()).filter(Boolean);
    remotes.sort((a, b) => (a === "origin" ? -1 : b === "origin" ? 1 : 0));
    for (const remote of remotes) {
      const found = await this.git
        .run(repoPath, ["show-ref", "--verify", "--quiet", `refs/remotes/${remote}/${branch}`])
        .then(
          () => true,
          () => false,
        );
      if (found) return `${remote}/${branch}`;
    }
    return null;
  }

  /**
   * Bring the repository up to date before a worktree is cut from it.
   *
   * "Pull first" is two different things depending on which branch you are
   * growing. A *new* branch has a base ref, and the freshest form of that ref
   * is its remote-tracking counterpart — so the new branch starts from
   * `origin/main` rather than from whatever `main` was when you last touched
   * it. An *existing* branch is the thing being checked out, so it is the thing
   * that has to move, and it may only move by a fast-forward: git is allowed to
   * catch a branch up, never to throw away commits on the way.
   *
   * A repository with no remote is not an error — there is simply nothing to
   * fetch, and saying so would be pedantry about a local-only repo.
   */
  private async freshen(
    repo: Omit<Repo, "available">,
    opts: { branch: string; baseRef?: string },
  ): Promise<{ pull: WorktreePull; baseRef?: string }> {
    const repoPath = repo.path;
    const { stdout: remotes } = await this.git.run(repoPath, ["remote"]).catch(() => ({
      stdout: "",
    }));
    if (!remotes.trim()) {
      return { pull: { fetched: false, basedOn: null, fastForwarded: null }, ...(opts.baseRef ? { baseRef: opts.baseRef } : {}) };
    }

    try {
      await this.git.runExclusive(repoPath, ["fetch", "--prune"]);
    } catch (err) {
      // Asked to start from the latest and we couldn't get it: the premise of
      // the request is broken, so stop rather than quietly cut a stale tree.
      // Untick the box and it is created from what is already here.
      const detail = err instanceof Error ? err.message : String(err);
      throw badRequest(`Couldn't fetch before creating the worktree: ${detail}`);
    }

    // A new branch: base it on the freshest form of the ref that was named.
    if (opts.baseRef) {
      const upstream = await this.upstreamOf(repoPath, opts.baseRef);
      if (!upstream || upstream === opts.baseRef) {
        return { pull: { fetched: true, basedOn: null, fastForwarded: null }, baseRef: opts.baseRef };
      }
      return {
        pull: { fetched: true, basedOn: upstream, fastForwarded: null },
        baseRef: upstream,
      };
    }

    // An existing branch: it is what gets checked out, so catch it up in place.
    const upstream = await this.upstreamOf(repoPath, opts.branch);
    if (!upstream) return { pull: { fetched: true, basedOn: null, fastForwarded: null } };

    // Never touch a branch that something is standing on: rewriting the ref
    // under a checked-out worktree leaves its index describing a tree that is
    // no longer there. Failing to find out counts as "yes, leave it alone".
    const checkedOut = await this.listWorktrees(repo.id).then(
      (list) => list.some((w) => w.branch === opts.branch),
      () => true,
    );
    if (checkedOut) return { pull: { fetched: true, basedOn: null, fastForwarded: null } };

    try {
      // Strictly behind, so moving it forward loses nothing. Anything else —
      // diverged, already current — is left exactly as it is.
      await this.git.run(repoPath, ["merge-base", "--is-ancestor", opts.branch, upstream]);
      const [{ stdout: at }, { stdout: to }] = await Promise.all([
        this.git.run(repoPath, ["rev-parse", opts.branch]),
        this.git.run(repoPath, ["rev-parse", upstream]),
      ]);
      if (at.trim() === to.trim()) {
        return { pull: { fetched: true, basedOn: null, fastForwarded: null } };
      }
      await this.git.runExclusive(repoPath, [
        "update-ref",
        `refs/heads/${opts.branch}`,
        upstream,
      ]);
      return { pull: { fetched: true, basedOn: null, fastForwarded: opts.branch } };
    } catch {
      // Diverged from its upstream. The branch is yours; git keeps it.
      return { pull: { fetched: true, basedOn: null, fastForwarded: null } };
    }
  }

  async createWorktree(
    repoId: string,
    opts: { branch: string; baseRef?: string; path?: string; pull?: boolean },
  ): Promise<CreatedWorktree> {
    const repo = this.requireRepo(repoId);
    if (!opts.branch.trim()) throw badRequest("Branch name is required");
    const branch = opts.branch.trim();
    if (branch.startsWith("-")) throw badRequest("Invalid branch name");

    const targetPath = opts.path
      ? resolve(opts.path)
      : join(dirname(repo.path), `${basename(repo.path)}-worktrees`, branch.replace(/\//g, "-"));

    // Before anything is written to disk, so a fetch that fails leaves no
    // half-made worktree behind to clean up.
    const wantsPull = opts.pull ?? this.store.preferences.pullBeforeWorktree;
    const freshened = wantsPull
      ? await this.freshen(repo, { branch, ...(opts.baseRef ? { baseRef: opts.baseRef } : {}) })
      : null;
    const baseRef = freshened?.baseRef ?? opts.baseRef;

    const args = ["worktree", "add"];
    const remoteRef = baseRef ? null : await this.remoteOnlyRef(repo.path, branch);
    if (baseRef) {
      args.push("-b", branch, targetPath, baseRef);
    } else if (remoteRef) {
      // Only on the remote: make the local branch here, tracking it, so push
      // and pull in the new worktree go straight back to where it came from.
      args.push("--track", "-b", branch, targetPath, remoteRef);
    } else {
      args.push(targetPath, branch);
    }
    await this.git.runExclusive(repo.path, args);

    // git reports worktrees by their real path, so an exact string match fails
    // whenever any part of the path is a symlink — /tmp on macOS, an external
    // volume, a symlinked home. The worktree is created and then reported
    // missing, which reads as a much worse failure than it is.
    const worktrees = await this.listWorktrees(repoId);
    const wanted = await realpath(targetPath).catch(() => targetPath);
    const created =
      worktrees.find((w) => w.path === targetPath) ?? worktrees.find((w) => w.path === wanted);
    if (!created) throw new Error("worktree created but not found in list");

    // Env files are gitignored, so the checkout left them behind and the tree
    // can't run yet. Copied from the main worktree, and never at the cost of
    // the worktree itself — it exists, and reporting it as a failure because a
    // file couldn't be read would be a lie about what happened.
    const copiedEnvFiles = this.store.preferences.copyEnvFiles
      ? await copyEnvFiles(this.git, repo.path, created.path).catch(() => [])
      : [];

    return { worktree: created, copiedEnvFiles, pull: freshened?.pull ?? null };
  }

  /**
   * Take a worktree off disk, and optionally its branch out of git with it.
   *
   * `git worktree remove` deletes the directory and the registration git keeps
   * for it — but the branch it had checked out survives, along with every
   * commit on it. That is the right default: the work is what you were after,
   * and the folder is only where it happened. `deleteBranch` is for the other
   * case, where the whole line of work is being abandoned and leaving the
   * branch behind just means finding it again in six months and not knowing.
   *
   * The branch goes second on purpose: git refuses to delete a branch that is
   * still checked out somewhere, so the worktree has to be gone first.
   */
  async removeWorktree(
    worktreeId: string,
    force: boolean,
    deleteBranch = false,
  ): Promise<void> {
    const { repo, worktree } = await this.resolveWorktree(worktreeId);
    if (worktree.isMain) throw badRequest("The main worktree cannot be removed");
    const args = ["worktree", "remove"];
    if (force) args.push("--force");
    args.push(worktree.path);
    await this.git.runExclusive(repo.path, args);

    if (deleteBranch && worktree.branch) {
      // -D when the removal was forced, because someone who has just agreed to
      // throw away uncommitted work is not asking to be stopped by "this branch
      // isn't merged"; -d otherwise, so unmerged commits still get a say.
      await this.git.runExclusive(repo.path, [
        "branch",
        force ? "-D" : "-d",
        worktree.branch,
      ]);
    }

    // The worktree is gone, so its assistants have nowhere to work. Their
    // sessions are stopped by the caller before we get here; this is the
    // registration, which would otherwise sit in the sidebar pointing at a
    // directory that no longer exists.
    for (const assistant of this.assistantsForWorktree(worktreeId)) {
      await this.store.removeAssistant(assistant.id);
    }

    if (this.focusedWorktreeId === worktreeId) this.setFocus(null);
  }

  /** Resolve a worktree ID across all registered repos. */
  async resolveWorktree(worktreeId: string): Promise<ResolvedWorktree> {
    const found = await this.tryResolveWorktree(worktreeId);
    if (!found) throw notFound("worktree");
    return found;
  }

  /**
   * Every git route starts here, and the plain answer — list every repository's
   * worktrees until one matches — costs a `git worktree list` per registered
   * repo, per request. The watcher alone asks several times a second while an
   * agent writes.
   *
   * So the repo a worktree was last found in is remembered and asked first. Only
   * the *repo* is remembered, never the worktree: its branch and path are still
   * read fresh, so a checkout or a removal is never answered from memory. A
   * miss falls back to the full scan.
   */
  async tryResolveWorktree(worktreeId: string): Promise<ResolvedWorktree | null> {
    const knownRepoId = this.worktreeRepo.get(worktreeId);
    const known = knownRepoId ? this.store.repos.find((r) => r.id === knownRepoId) : undefined;
    if (known) {
      const found = await this.findIn({ ...known, available: true }, worktreeId);
      if (found) return found;
      this.worktreeRepo.delete(worktreeId);
    }

    for (const r of await this.listRepos()) {
      if (!r.available || r.id === knownRepoId) continue;
      const found = await this.findIn(r, worktreeId);
      if (found) {
        this.worktreeRepo.set(worktreeId, r.id);
        return found;
      }
    }
    return null;
  }

  private async findIn(repo: Repo, worktreeId: string): Promise<ResolvedWorktree | null> {
    let worktrees: Worktree[];
    try {
      worktrees = await this.listWorktrees(repo.id);
    } catch {
      return null;
    }
    const worktree = worktrees.find((w) => w.id === worktreeId);
    return worktree ? { repo, worktree } : null;
  }

  // ---------- assistants ----------

  /**
   * The extra agents in a repository, across all of its worktrees.
   *
   * Asked per repository rather than per worktree because that is the shape the
   * sidebar draws: one repo, its worktrees, and under each of them whatever it
   * is keeping. Thirty worktrees would otherwise be thirty requests to answer a
   * question about one list.
   */
  listAssistants(repoId: string): Assistant[] {
    this.requireRepo(repoId);
    return this.store.assistants.filter((a) => a.repoId === repoId);
  }

  assistantsForWorktree(worktreeId: string): Assistant[] {
    return this.store.assistants.filter((a) => a.worktreeId === worktreeId);
  }

  /**
   * Make a second agent in a worktree that already has one.
   *
   * The worktree has to exist — an assistant's whole definition is the
   * directory it works in — and the name is required, because the one thing
   * that tells two of them apart on a sidebar row is what you called them.
   */
  async createAssistant(worktreeId: string, rawName: string): Promise<Assistant> {
    const name = rawName.trim();
    if (!name) throw badRequest("Assistant name is required");
    const { repo } = await this.resolveWorktree(worktreeId);

    const existing = this.assistantsForWorktree(worktreeId);
    if (existing.length >= MAX_ASSISTANTS_PER_WORKTREE) {
      throw badRequest(
        `A worktree can hold ${MAX_ASSISTANTS_PER_WORKTREE} assistants; remove one first`,
      );
    }
    if (existing.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
      throw conflict(`This worktree already has an assistant called "${name}"`);
    }

    const assistant: Assistant = {
      // Random rather than derived: two assistants in one worktree differ only
      // by name, and a name is a thing people change.
      id: `${ASSISTANT_PREFIX}${freshId()}`,
      worktreeId,
      repoId: repo.id,
      name,
      createdAt: now(),
    };
    await this.store.addAssistant(assistant);
    return assistant;
  }

  async renameAssistant(assistantId: string, rawName: string): Promise<Assistant> {
    const name = rawName.trim();
    if (!name) throw badRequest("Assistant name is required");
    const current = this.store.assistants.find((a) => a.id === assistantId);
    if (!current) throw notFound("assistant");
    const clash = this.assistantsForWorktree(current.worktreeId).some(
      (a) => a.id !== assistantId && a.name.toLowerCase() === name.toLowerCase(),
    );
    if (clash) throw conflict(`This worktree already has an assistant called "${name}"`);
    const renamed = await this.store.renameAssistant(assistantId, name);
    if (!renamed) throw notFound("assistant");
    return renamed;
  }

  /** Forget one. Idempotent: removing what is already gone is not an error. */
  async removeAssistant(assistantId: string): Promise<void> {
    await this.store.removeAssistant(assistantId);
  }

  /**
   * Where an assistant runs. Resolved through its worktree every time rather
   * than from a path stored on the record, so a worktree that has moved or been
   * removed is found out here rather than by handing an agent a dead directory.
   */
  async resolveAssistant(assistantId: string): Promise<ResolvedAssistant> {
    const assistant = this.store.assistants.find((a) => a.id === assistantId);
    if (!assistant) throw notFound("assistant");
    const { repo, worktree } = await this.resolveWorktree(assistant.worktreeId);
    return { assistant, repo, worktree };
  }

  // ---------- focus ----------

  get focused(): string | null {
    return this.focusedWorktreeId;
  }

  setFocus(worktreeId: string | null): void {
    if (this.focusedWorktreeId === worktreeId) return;
    this.focusedWorktreeId = worktreeId;
    this.onFocusChange(worktreeId);
    void this.syncWatched();
  }

  /**
   * Everything the panes hold. Focus stays a single id — it is what quick-start
   * and `focus.changed` mean by "where you are" — and this runs beside it as
   * the wider set of worktrees that have to stay live.
   */
  get openWorktrees(): string[] {
    return [...this.paneWorktreeIds];
  }

  async setOpenWorktrees(worktreeIds: string[]): Promise<void> {
    this.paneWorktreeIds = new Set(worktreeIds);
    await this.syncWatched();
  }

  /**
   * Resolve the union of the panes and the focused worktree, and hand it to
   * whoever is watching. Focus is unioned in rather than assumed to be among
   * the panes: it can move without the client saying anything — a quick-start,
   * or the focused worktree being removed — and a focused worktree that isn't
   * being watched is a panel that quietly stops updating.
   *
   * Ids that no longer resolve are dropped rather than raised: a pane holding a
   * worktree someone deleted from a terminal shouldn't fail the whole call.
   */
  private async syncWatched(): Promise<void> {
    const wanted = new Set(this.paneWorktreeIds);
    if (this.focusedWorktreeId) wanted.add(this.focusedWorktreeId);

    const resolved: { worktreeId: string; path: string }[] = [];
    for (const id of wanted) {
      const found = await this.tryResolveWorktree(id);
      if (found) resolved.push({ worktreeId: id, path: found.worktree.path });
    }
    this.onOpenChange(resolved);
  }
}
