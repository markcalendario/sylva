import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { MAX_ASSISTANTS_PER_WORKTREE } from "sylva-shared";
import { GitService } from "../src/services/git.js";
import { Store } from "../src/services/store.js";
import { Workspace } from "../src/services/workspace.js";

async function context() {
  const home = await mkdtemp(join(tmpdir(), "sylva-home-"));
  const parent = await mkdtemp(join(tmpdir(), "sylva-repos-"));
  const store = new Store(home);
  await store.init();
  const workspace = new Workspace(store, new GitService());
  const repo = await workspace.createRepo(parent, "orchard");
  const { worktree } = await workspace.createWorktree(repo.id, {
    branch: "feature/night-mode",
    baseRef: "main",
  });
  return { home, store, workspace, repo, worktree };
}

describe("assistants", () => {
  let ctx: Awaited<ReturnType<typeof context>>;

  beforeEach(async () => {
    ctx = await context();
  });

  it("belongs to a worktree, and works where that worktree is", async () => {
    const assistant = await ctx.workspace.createAssistant(ctx.worktree.id, "reviewer");

    expect(assistant.name).toBe("reviewer");
    expect(assistant.worktreeId).toBe(ctx.worktree.id);
    expect(assistant.repoId).toBe(ctx.repo.id);
    // The id has to be recognisable as a session target that isn't a worktree.
    expect(assistant.id.startsWith("assistant-")).toBe(true);

    const resolved = await ctx.workspace.resolveAssistant(assistant.id);
    expect(resolved.worktree.path).toBe(ctx.worktree.path);
  });

  it("lists by repository and by worktree", async () => {
    await ctx.workspace.createAssistant(ctx.worktree.id, "reviewer");
    await ctx.workspace.createAssistant(ctx.worktree.id, "scout");

    expect(ctx.workspace.listAssistants(ctx.repo.id).map((a) => a.name)).toEqual([
      "reviewer",
      "scout",
    ]);
    expect(ctx.workspace.assistantsForWorktree(ctx.worktree.id)).toHaveLength(2);
    expect(ctx.workspace.assistantsForWorktree("nobody")).toHaveLength(0);
  });

  it("refuses two of the same name in one worktree, whatever the case", async () => {
    await ctx.workspace.createAssistant(ctx.worktree.id, "reviewer");
    await expect(ctx.workspace.createAssistant(ctx.worktree.id, "Reviewer")).rejects.toThrow(
      /already has an assistant/,
    );
    expect(ctx.workspace.assistantsForWorktree(ctx.worktree.id)).toHaveLength(1);
  });

  it("refuses one in a worktree that doesn't exist", async () => {
    await expect(ctx.workspace.createAssistant("nowhere", "reviewer")).rejects.toThrow(/worktree/);
  });

  it("stops at the cap rather than growing forever", async () => {
    for (let i = 0; i < MAX_ASSISTANTS_PER_WORKTREE; i++) {
      await ctx.workspace.createAssistant(ctx.worktree.id, `helper-${i}`);
    }
    await expect(ctx.workspace.createAssistant(ctx.worktree.id, "one-too-many")).rejects.toThrow(
      /remove one first/,
    );
  });

  it("renames, and keeps names unique while doing it", async () => {
    const first = await ctx.workspace.createAssistant(ctx.worktree.id, "reviewer");
    await ctx.workspace.createAssistant(ctx.worktree.id, "scout");

    const renamed = await ctx.workspace.renameAssistant(first.id, "critic");
    expect(renamed.name).toBe("critic");
    await expect(ctx.workspace.renameAssistant(first.id, "scout")).rejects.toThrow(
      /already has an assistant/,
    );
  });

  it("survives a restart, because it is not derived from a session", async () => {
    await ctx.workspace.createAssistant(ctx.worktree.id, "reviewer");

    const reopened = new Store(ctx.home);
    await reopened.init();
    expect(reopened.assistants.map((a) => a.name)).toEqual(["reviewer"]);
  });

  it("goes when its worktree goes", async () => {
    await ctx.workspace.createAssistant(ctx.worktree.id, "reviewer");
    await ctx.workspace.removeWorktree(ctx.worktree.id, true);

    expect(ctx.workspace.assistantsForWorktree(ctx.worktree.id)).toHaveLength(0);
    expect(ctx.workspace.listAssistants(ctx.repo.id)).toHaveLength(0);
  });

  it("goes when its repository is forgotten", async () => {
    await ctx.workspace.createAssistant(ctx.worktree.id, "reviewer");
    await ctx.workspace.removeRepo(ctx.repo.id);

    expect(ctx.store.assistants).toHaveLength(0);
  });
});
