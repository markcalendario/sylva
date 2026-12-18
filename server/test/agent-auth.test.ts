import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createContext } from "../src/context.js";
import { Store } from "../src/services/store.js";

const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234";

const dirs: string[] = [];
const savedEnv = process.env.ANTHROPIC_API_KEY;
afterEach(async () => {
  if (savedEnv === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedEnv;
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "sylva-auth-"));
  dirs.push(dir);
  return dir;
}

describe("agent sign-in", () => {
  it("starts on the subscription and ignores a key Sylva was launched with", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-from-the-shell";
    const store = new Store(await tempDir());
    await store.init();
    expect(store.agentAuth).toEqual({ mode: "subscription", hasKey: false, keyHint: null });
    expect(store.agentEnv().ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("saves the key readable only by its owner and survives a restart", async () => {
    const dir = await tempDir();
    const store = new Store(dir);
    await store.init();
    await store.setAgentAuth("apiKey", KEY);

    const file = join(dir, "credentials.json");
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readFile(join(dir, "settings.json"), "utf8")).not.toContain(KEY);

    const again = new Store(dir);
    await again.init();
    expect(again.agentAuth).toEqual({ mode: "apiKey", hasKey: true, keyHint: "1234" });
    expect(again.agentEnv().ANTHROPIC_API_KEY).toBe(KEY);
  });

  it("never sends the key back, and refuses API mode without one", async () => {
    const app = await buildApp(await createContext(await tempDir()));
    const headers = { host: "localhost", "content-type": "application/json" };

    const noKey = await app.inject({
      method: "PUT",
      url: "/api/auth",
      headers,
      payload: { mode: "apiKey" },
    });
    expect(noKey.statusCode).toBe(400);

    const junk = await app.inject({
      method: "PUT",
      url: "/api/auth",
      headers,
      payload: { mode: "apiKey", apiKey: "hello" },
    });
    expect(junk.statusCode).toBe(400);

    const saved = await app.inject({
      method: "PUT",
      url: "/api/auth",
      headers,
      payload: { mode: "apiKey", apiKey: KEY },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).not.toContain(KEY);

    const back = await app.inject({
      method: "PUT",
      url: "/api/auth",
      headers,
      payload: { mode: "subscription" },
    });
    expect(back.json()).toEqual({ mode: "subscription", hasKey: true, keyHint: "1234" });

    const forgot = await app.inject({
      method: "PUT",
      url: "/api/auth",
      headers,
      payload: { mode: "subscription", apiKey: null },
    });
    expect(forgot.json()).toEqual({ mode: "subscription", hasKey: false, keyHint: null });
    await app.close();
  });
});
