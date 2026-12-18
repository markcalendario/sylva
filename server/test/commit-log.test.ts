import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { GitService } from "../src/services/git.js";
import { GitOps } from "../src/services/gitOps.js";
import { Store } from "../src/services/store.js";
import { Workspace } from "../src/services/workspace.js";

/** A real repository: the log's paging and ref names are git's answers, not ours. */
async function repo() {
  const home = await mkdtemp(join(tmpdir(), "sylva-home-"));
  const parent = await mkdtemp(join(tmpdir(), "sylva-repos-"));
  const store = new Store(home);
  await store.init();
  const git = new GitService();
  const workspace = new Workspace(store, git);
  const gitOps = new GitOps(git, workspace);
  const created = await workspace.createRepo(parent, "orchard");
  const main = (await workspace.listWorktrees(created.id)).find((w) => w.isMain);
  if (!main) throw new Error("no main worktree");
  return { gitOps, git, path: created.path, worktreeId: main.id };
}

describe("commit log", () => {
  let ctx: Awaited<ReturnType<typeof repo>>;

  async function commit(name: string): Promise<string> {
    await writeFile(join(ctx.path, `${name}.txt`), `${name}\n`);
    await ctx.git.run(ctx.path, ["add", "."]);
    await ctx.git.run(ctx.path, ["commit", "-m", name]);
    const { stdout } = await ctx.git.run(ctx.path, ["rev-parse", "HEAD"]);
    return stdout.trim();
  }

  beforeEach(async () => {
    ctx = await repo();
  });

  it("pages through history newest first, saying when there is more", async () => {
    await commit("one");
    await commit("two");
    await commit("three");

    const first = await ctx.gitOps.commitLog(ctx.worktreeId, { limit: 2 });
    expect(first.commits.map((c) => c.subject)).toEqual(["three", "two"]);
    expect(first.hasMore).toBe(true);

    const rest = await ctx.gitOps.commitLog(ctx.worktreeId, { skip: 2, limit: 50 });
    expect(rest.commits[0]?.subject).toBe("one");
    expect(rest.hasMore).toBe(false);
  });

  it("names each commit's parents", async () => {
    const parent = await commit("one");
    const child = await commit("two");
    const { commits } = await ctx.gitOps.commitLog(ctx.worktreeId);
    expect(commits.find((c) => c.sha === child)?.parents).toEqual([parent]);
  });

  it("tells HEAD's branch, other branches and tags apart — even a branch with a slash", async () => {
    await commit("one");
    await ctx.git.run(ctx.path, ["branch", "feature/x"]);
    await ctx.git.run(ctx.path, ["tag", "v1"]);

    const { commits } = await ctx.gitOps.commitLog(ctx.worktreeId);
    const refs = commits[0]?.refs ?? [];
    const { stdout } = await ctx.git.run(ctx.path, ["branch", "--show-current"]);
    expect(refs).toContainEqual({ name: stdout.trim(), kind: "head" });
    expect(refs).toContainEqual({ name: "feature/x", kind: "branch" });
    expect(refs).toContainEqual({ name: "v1", kind: "tag" });
  });

  it("includes other branches only when asked", async () => {
    await commit("one");
    const { stdout } = await ctx.git.run(ctx.path, ["branch", "--show-current"]);
    await ctx.git.run(ctx.path, ["checkout", "-b", "side"]);
    await commit("on side");
    await ctx.git.run(ctx.path, ["checkout", stdout.trim()]);

    const mine = await ctx.gitOps.commitLog(ctx.worktreeId);
    expect(mine.commits.map((c) => c.subject)).not.toContain("on side");

    const all = await ctx.gitOps.commitLog(ctx.worktreeId, { all: true });
    expect(all.commits.map((c) => c.subject)).toContain("on side");
  });

  it("reports HEAD in the status, so the history can follow it", async () => {
    const sha = await commit("one");
    const status = await ctx.gitOps.status(ctx.worktreeId);
    expect(status.head).toBe(sha);
  });
});
