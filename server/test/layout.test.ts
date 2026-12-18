import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Store } from "../src/services/store.js";
import { buildApp } from "../src/app.js";
import { createContext } from "../src/context.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function freshStore(dir?: string): Promise<Store> {
  const base = dir ?? (await mkdtemp(join(tmpdir(), "sylva-layout-")));
  if (!dir) dirs.push(base);
  const store = new Store(base);
  await store.init();
  return store;
}

describe("workspace layout", () => {
  it("survives a restart", async () => {
    const store = await freshStore();
    await store.setLayout("worktreeOrder", { repo: ["b", "a"] });
    const again = await freshStore(store.baseDir);
    expect(again.layout).toEqual({ worktreeOrder: { repo: ["b", "a"] } });
  });

  it("is read and written over the API, for known keys only", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sylva-layout-"));
    dirs.push(dir);
    const app = await buildApp(await createContext(dir));
    const headers = { host: "localhost", "content-type": "application/json" };

    const put = await app.inject({ method: "PUT", url: "/api/layout/panes", headers, payload: { worktreeId: "w1" } });
    expect(put.statusCode).toBe(200);
    const get = await app.inject({ method: "GET", url: "/api/layout", headers: { host: "sylva.local:5173" } });
    expect(get.json()).toEqual({ panes: { worktreeId: "w1" } });

    const bad = await app.inject({ method: "PUT", url: "/api/layout/theme", headers, payload: "{}" });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });
});
