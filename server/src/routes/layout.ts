import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { LAYOUT_KEYS } from "sylva-shared";
import type { AppContext } from "../context.js";

const keySchema = z.object({ key: z.enum(LAYOUT_KEYS) });

/** The workspace layout, shared by every browser that opens Sylva. */
export function registerLayoutRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get("/api/layout", async () => ctx.store.layout);

  app.put("/api/layout/:key", async (req) => {
    const { key } = keySchema.parse(req.params);
    await ctx.store.setLayout(key, req.body ?? null);
    return { ok: true };
  });
}
